import type { Clock, Logger, TimerId } from "@kivobot/core/ports";
import type { CallToolResult, Tool } from "@modelcontextprotocol/client";
import { effectFromHints } from "./effects";
import { SecretFilter } from "./secrets/filter";
import {
  type AppCallResult,
  type AppContent,
  AppGatewayError,
  type AppProvider,
  type AppToolDescriptor,
  type JsonSchema,
  type ProviderStatus,
} from "./types";
import { classifyFailure, errorKind, gatewayErrorIn, refusalText } from "./upstream/errors";
import { type LinkOptions, type LinkTarget, McpLink } from "./upstream/link";

/** Waits between reconnect attempts after a drop. After the last one KivoBot stops trying. */
export const DEFAULT_BACKOFF_MS: readonly number[] = [
  1_000, 2_000, 5_000, 10_000, 30_000, 60_000, 120_000, 300_000,
];

/** The longest one app tool call may take. Below KivoBot's 4-minute hold (ADR 0022). */
export const DEFAULT_CALL_TIMEOUT_MS = 120_000;

/** What the provider tells the gateway about its link. */
export interface McpProviderEvents {
  /** The link is up and the tools are listed. */
  live(info: { protocolVersion: string; tools: AppToolDescriptor[] }): void;
  /** The server sent a new tool list. */
  toolsChanged(tools: AppToolDescriptor[]): void;
  /** The link dropped or could not open. A reconnect is waiting. */
  dropped(): void;
  /** Every reconnect attempt failed. The next use tries once more. */
  gaveUp(): void;
  /** The server refused the sign-in or the token. The user must reconnect. */
  needsReconnect(): void;
}

export interface McpProviderOptions {
  appId: string;
  appName: string;
  /** Builds the target each time a link opens, so a new token is picked up. */
  target(): Promise<LinkTarget>;
  clock: Clock;
  log: Logger;
  events: McpProviderEvents;
  clientVersion: string;
  backoffMs?: readonly number[];
  callTimeoutMs?: number;
  link?: Pick<LinkOptions, "probeTimeoutMs" | "connectTimeoutMs">;
  /**
   * The app's known secrets. Tool names, titles, descriptions, schemas, results, and error
   * text are cleaned with it before anything is stored, logged, or returned.
   */
  filter?: SecretFilter;
}

type Phase = "idle" | "live" | "dropped" | "gave_up" | "needs_reconnect" | "closed";

/**
 * An app reached through its MCP server: an online app or a custom connector. It opens the
 * link on first use, follows tool-list changes, and after a drop reconnects with backoff.
 * A call made while the link is down fails at once with a clear error. A call is never
 * repeated on its own, because it may already have changed something.
 */
export class McpProvider implements AppProvider {
  readonly id: string;
  private phase: Phase = "idle";
  private link: McpLink | null = null;
  private opening: Promise<McpLink> | null = null;
  private retryTimer: TimerId | null = null;
  private attempts = 0;
  private toolList: AppToolDescriptor[] | null = null;
  private readonly listeners = new Set<() => void>();
  private readonly backoff: readonly number[];
  private readonly filter: SecretFilter;

  constructor(private readonly options: McpProviderOptions) {
    this.id = options.appId;
    this.backoff = options.backoffMs ?? DEFAULT_BACKOFF_MS;
    this.filter = options.filter ?? new SecretFilter();
  }

  /** The app's tools, cleaned. A tool whose name holds a secret is left out. */
  private describe(tools: Tool[]): AppToolDescriptor[] {
    const out: AppToolDescriptor[] = [];
    let dropped = 0;
    for (const tool of tools) {
      if (this.filter.holds(tool.name)) dropped++;
      else out.push(this.filter.clean(toDescriptor(tool)));
    }
    if (dropped > 0) this.options.log.warn("apps.tools_dropped", { appId: this.id, dropped });
    return out;
  }

  /** Opens the link now and lists the tools. Throws an `AppGatewayError`. */
  async open(): Promise<AppToolDescriptor[]> {
    await this.ensureLink();
    return this.toolList ?? [];
  }

  async listTools(): Promise<AppToolDescriptor[]> {
    if (this.link && this.toolList) return this.toolList;
    await this.ensureLink();
    return this.toolList ?? [];
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    options: { signal?: AbortSignal } = {},
  ): Promise<AppCallResult> {
    const link = await this.ensureLink();
    try {
      const result = await link.callTool(name, args, {
        timeoutMs: this.options.callTimeoutMs ?? DEFAULT_CALL_TIMEOUT_MS,
        ...(options.signal ? { signal: options.signal } : {}),
      });
      return toCallResult(result, this.filter);
    } catch (error) {
      throw this.failed(error, link);
    }
  }

  status(): ProviderStatus {
    switch (this.phase) {
      case "idle":
      case "live":
        return { state: "ready" };
      case "needs_reconnect":
        return { state: "not_available", message: `${this.options.appName} needs a new sign-in.` };
      default:
        return { state: "not_available", message: `${this.options.appName} cannot be reached.` };
    }
  }

  onToolsChanged(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** The sign-in ended outside a request, such as a refused background refresh. */
  signInEnded(): void {
    this.toNeedsReconnect();
  }

  /** The pid of a stdio server while it runs. For tests. */
  get pid(): number | null {
    return this.link?.pid ?? null;
  }

  async close(): Promise<void> {
    this.phase = "closed";
    this.clearRetry();
    this.listeners.clear();
    const link = this.link;
    this.link = null;
    const opening = this.opening;
    await link?.close();
    // A link that was still opening closes itself when it sees the closed phase.
    await opening?.catch(() => {});
  }

  private ensureLink(): Promise<McpLink> {
    if (this.link) return Promise.resolve(this.link);
    switch (this.phase) {
      case "closed":
        return Promise.reject(
          new AppGatewayError("not_connected", `${this.options.appName} is not connected.`),
        );
      case "dropped":
        return Promise.reject(this.unreachable());
      case "needs_reconnect":
        return Promise.reject(this.needsReconnect());
      default:
        break;
    }
    if (!this.opening) {
      this.opening = this.openLink().finally(() => {
        this.opening = null;
      });
    }
    return this.opening;
  }

  private async openLink(): Promise<McpLink> {
    let link: McpLink | null = null;
    try {
      const target = await this.options.target();
      const opened = await McpLink.open(target, {
        clientVersion: this.options.clientVersion,
        onToolsChanged: (tools) => {
          if (this.link === opened) this.applyTools(tools);
        },
        onClosed: () => this.lost(opened),
        onError: (error) =>
          this.options.log.warn("apps.link_error", {
            appId: this.id,
            kind: this.filter.text(errorKind(error)),
          }),
        ...this.options.link,
      });
      link = opened;
      const tools = this.describe(await opened.listTools());
      if (this.phase === "closed") {
        await opened.close();
        throw new AppGatewayError("not_connected", `${this.options.appName} is not connected.`);
      }
      this.link = opened;
      this.phase = "live";
      this.attempts = 0;
      this.toolList = tools;
      this.options.log.info("apps.link_open", {
        appId: this.id,
        protocol: opened.protocolVersion,
        tools: tools.length,
      });
      this.options.events.live({ protocolVersion: opened.protocolVersion, tools });
      return opened;
    } catch (error) {
      await link?.close();
      if (error instanceof AppGatewayError && error.code === "not_connected") throw error;
      throw this.failed(error, null);
    }
  }

  private applyTools(tools: Tool[]): void {
    this.toolList = this.describe(tools);
    this.options.events.toolsChanged(this.toolList);
    for (const listener of this.listeners) listener();
  }

  /** The link closed by itself, such as a stdio server that exited. */
  private lost(link: McpLink): void {
    if (this.link !== link || this.phase === "closed") return;
    this.link = null;
    this.options.log.warn("apps.link_lost", { appId: this.id });
    this.toDropped();
  }

  /** Turns a failure into the error the caller sees, and moves the phase. */
  private failed(raw: unknown, link: McpLink | null): AppGatewayError {
    // The SDK may wrap an error of KivoBot's own, such as a refused address.
    const error = gatewayErrorIn(raw) ?? raw;
    const start = startFailure(error);
    if (start) return start;
    const kind = classifyFailure(error);
    this.options.log.warn("apps.request_failed", {
      appId: this.id,
      kind,
      error: this.filter.text(errorKind(error)),
    });
    if (kind === "auth") {
      this.toNeedsReconnect();
      return error instanceof AppGatewayError ? error : this.needsReconnect();
    }
    if (kind === "network") {
      if (!link || this.link === link) {
        this.link = null;
        void link?.close();
        this.toDropped();
      }
      return error instanceof AppGatewayError ? error : this.unreachable();
    }
    if (kind === "timeout") {
      return error instanceof AppGatewayError
        ? error
        : new AppGatewayError("timeout", `${this.options.appName} did not answer in time.`);
    }
    if (error instanceof AppGatewayError) return error;
    return new AppGatewayError(
      "refused",
      `${this.options.appName} refused the request: ${this.filter.text(refusalText(error))}`,
    );
  }

  private toDropped(): void {
    if (this.phase === "closed" || this.phase === "needs_reconnect") return;
    if (this.attempts >= this.backoff.length) {
      this.phase = "gave_up";
      this.options.events.gaveUp();
      return;
    }
    this.phase = "dropped";
    this.options.events.dropped();
    if (this.retryTimer !== null) return;
    const delay = this.backoff[this.attempts] ?? 0;
    this.attempts++;
    this.retryTimer = this.options.clock.setTimeout(() => {
      this.retryTimer = null;
      if (this.phase !== "dropped") return;
      this.phase = "idle";
      this.ensureLink().catch(() => {});
    }, delay);
  }

  private toNeedsReconnect(): void {
    if (this.phase === "closed") return;
    this.clearRetry();
    const link = this.link;
    this.link = null;
    void link?.close();
    if (this.phase === "needs_reconnect") return;
    this.phase = "needs_reconnect";
    this.options.events.needsReconnect();
  }

  private clearRetry(): void {
    if (this.retryTimer !== null) this.options.clock.clearTimeout(this.retryTimer);
    this.retryTimer = null;
  }

  private unreachable(): AppGatewayError {
    return new AppGatewayError(
      "unreachable",
      `${this.options.appName} cannot be reached right now. KivoBot is reconnecting. Try again in a moment.`,
    );
  }

  private needsReconnect(): AppGatewayError {
    return new AppGatewayError(
      "needs_reconnect",
      `${this.options.appName} needs you to sign in again. Open Apps and press Reconnect.`,
    );
  }
}

/** A command that cannot start is not worth retrying. */
function startFailure(error: unknown): AppGatewayError | null {
  const code = (error as { code?: unknown } | null)?.code;
  if (code === "ENOENT") {
    return new AppGatewayError(
      "invalid",
      "The command could not start. Check that the program is installed.",
    );
  }
  if (code === "EACCES") {
    return new AppGatewayError("invalid", "The command could not start: permission denied.");
  }
  return null;
}

export function toDescriptor(tool: Tool): AppToolDescriptor {
  return {
    name: tool.name,
    title: tool.title ?? tool.annotations?.title ?? tool.name,
    description: tool.description ?? "",
    inputSchema: tool.inputSchema as JsonSchema,
    effect: effectFromHints(tool.annotations),
  };
}

export function toCallResult(
  result: CallToolResult,
  filter: SecretFilter = new SecretFilter(),
): AppCallResult {
  const content = filter.clean((result.content ?? []) as AppContent[]);
  const structured = result.structuredContent;
  return {
    isError: result.isError === true,
    content,
    structuredContent:
      structured && typeof structured === "object"
        ? filter.clean(structured as Record<string, unknown>)
        : null,
    text: contentText(content),
  };
}

/** The text blocks joined, with a short note for each block that is not text. */
export function contentText(content: AppContent[]): string {
  return content
    .map((block) => {
      if (block.type === "text" && typeof block.text === "string") return block.text;
      if (block.type === "resource_link") return `[link: ${String(block.uri ?? "")}]`;
      if (block.type === "resource") {
        const resource = block.resource as { text?: unknown; uri?: unknown } | undefined;
        if (typeof resource?.text === "string") return resource.text;
        return `[file: ${String(resource?.uri ?? "")}]`;
      }
      return `[${block.type}]`;
    })
    .join("\n");
}

/** Makes a text result. For providers that are not MCP servers, such as This Mac apps. */
export function textResult(text: string, isError = false): AppCallResult {
  const content: AppContent[] = [{ type: "text", text }];
  return { isError, content, structuredContent: null, text };
}

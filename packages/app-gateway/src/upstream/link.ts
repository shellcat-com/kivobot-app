import {
  type AuthProvider,
  type CallToolResult,
  Client,
  SdkError,
  SdkErrorCode,
  StreamableHTTPClientTransport,
  type Tool,
  type Transport,
} from "@modelcontextprotocol/client";
import { ProcessGroupStdioTransport, type StdioServerParams } from "./stdio";

/** Where an app's MCP server is. */
export type LinkTarget =
  | {
      kind: "http";
      url: string;
      auth: AuthProvider | null;
      /** Every request goes through it. The gateway's checks each address first. */
      fetch?: typeof fetch;
    }
  | ({ kind: "stdio" } & StdioServerParams);

export interface LinkOptions {
  clientVersion: string;
  /** The server changed its tool list. Carries the new list. */
  onToolsChanged(tools: Tool[]): void;
  /** The link closed without `close()`: a stdio server exited, or the stream ended. */
  onClosed(): void;
  /** Errors the SDK reports outside a request. Only their kind is logged. */
  onError?(error: Error): void;
  /** How long `server/discover` may take before the client decides (default 15 s). */
  probeTimeoutMs?: number;
  /** How long connecting may take in all (default 30 s). */
  connectTimeoutMs?: number;
}

const DEFAULT_PROBE_MS = 15_000;
const DEFAULT_CONNECT_MS = 30_000;

/**
 * One live MCP session with one app's server. It speaks both protocol forms: the client
 * probes with `server/discover` (2026-07-28) and falls back to `initialize` (2025) when the
 * server does not know it.
 */
export class McpLink {
  private closing = false;

  private constructor(
    private readonly client: Client,
    private readonly transport: Transport,
    /** The protocol version both sides agreed on, such as `2026-07-28` or `2025-11-25`. */
    readonly protocolVersion: string,
  ) {}

  static async open(target: LinkTarget, options: LinkOptions): Promise<McpLink> {
    try {
      return await McpLink.connect(target, options, "auto");
    } catch (error) {
      // A stdio server built on an SDK that exits on any request before `initialize` closes
      // during the probe. Start it again and use the older form straight away.
      if (target.kind === "stdio" && closedDuringProbe(error)) {
        return McpLink.connect(target, options, "legacy");
      }
      throw error;
    }
  }

  private static async connect(
    target: LinkTarget,
    options: LinkOptions,
    mode: "auto" | "legacy",
  ): Promise<McpLink> {
    let link: McpLink | null = null;
    const client = new Client(
      { name: "KivoBot", version: options.clientVersion },
      {
        versionNegotiation: {
          mode,
          probe: { timeoutMs: options.probeTimeoutMs ?? DEFAULT_PROBE_MS },
        },
        listChanged: {
          tools: {
            onChanged: (error, tools) => {
              if (!error && tools) options.onToolsChanged(tools);
            },
          },
        },
      },
    );
    const transport = makeTransport(target);
    client.onclose = () => {
      if (link && !link.closing) options.onClosed();
    };
    client.onerror = (error) => options.onError?.(error);
    await client.connect(transport, { timeout: options.connectTimeoutMs ?? DEFAULT_CONNECT_MS });
    link = new McpLink(client, transport, client.getNegotiatedProtocolVersion() ?? "unknown");
    return link;
  }

  /** Every tool, across pages. */
  async listTools(): Promise<Tool[]> {
    const result = await this.client.listTools();
    return result.tools;
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    options: { signal?: AbortSignal; timeoutMs: number },
  ): Promise<CallToolResult> {
    return this.client.callTool(
      { name, arguments: args },
      {
        timeout: options.timeoutMs,
        ...(options.signal ? { signal: options.signal } : {}),
      },
    );
  }

  /** The pid of a stdio server, for tests. */
  get pid(): number | null {
    return this.transport instanceof ProcessGroupStdioTransport ? this.transport.pid : null;
  }

  async close(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
    await this.client.close().catch(() => {});
    await this.transport.close().catch(() => {});
  }
}

function makeTransport(target: LinkTarget): Transport {
  if (target.kind === "http") {
    return new StreamableHTTPClientTransport(new URL(target.url), {
      ...(target.auth ? { authProvider: target.auth } : {}),
      ...(target.fetch ? { fetch: target.fetch } : {}),
      // A sign-in redirect to another site never happens behind the user's back.
      redirectPolicy: "same-origin",
    });
  }
  return new ProcessGroupStdioTransport({
    command: target.command,
    args: target.args,
    env: target.env,
    ...(target.cwd ? { cwd: target.cwd } : {}),
  });
}

function closedDuringProbe(error: unknown): boolean {
  return (
    error instanceof SdkError &&
    error.code === SdkErrorCode.EraNegotiationFailed &&
    /closed/i.test(error.message)
  );
}

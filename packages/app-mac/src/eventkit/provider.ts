// Calendar or Reminders through the EventKit helper (T44), with the AppleScript provider as
// the fallback when the helper cannot be built or started. The tools have the same names and
// shapes on both paths. `access()` says which path is in use, for the app's details.
//
// Permission: Connect (status) asks macOS, which shows its prompt the first time. A tool call
// checks the access once per daemon run and asks too if macOS has not asked yet. When access
// is refused, the call fails with words that say where to turn it on, and `access().denied`
// lets the details show a button to that page of System Settings.

import {
  type AppCallResult,
  AppGatewayError,
  type AppProvider,
  type AppToolDescriptor,
  type ProviderStatus,
  textResult,
} from "@kivobot/app-gateway";
import type { MacAccess, MacAccessFallback } from "@kivobot/contracts";
import { type MacAppProvider, prepareInput, STATUS_TIMEOUT_MS } from "../provider";
import { check, toJsonSchema } from "../schema";
import type { MacApp, MacTool } from "../spec";
import { eventCardLine, type FoundEvent } from "./card";
import {
  EVENTKIT_CALL_TIMEOUT_MS,
  type EventKitHelper,
  type HelperOp,
  type HelperReply,
} from "./helper";
import { type EventKitEntity, eventKitTools, helperInput } from "./tools";

export interface EventKitProviderOptions {
  helper: EventKitHelper;
  entity: EventKitEntity;
  /** The AppleScript provider for the same app. */
  fallback: MacAppProvider;
  /** Default: 15 seconds. */
  callTimeoutMs?: number;
  /** How long the macOS prompt may wait for the user. Default: 60 seconds. */
  accessTimeoutMs?: number;
  /** Default: `process.platform`. */
  platform?: string;
  /** Told when the helper is built or falls back, for the daemon's log. */
  onPath?: (event: {
    appId: string;
    path: "eventkit" | "applescript";
    detail: string | null;
    ms?: number;
  }) => void;
}

/** Plain words for the data each app keeps. */
const WORDS: Record<EventKitEntity, { data: string; page: string }> = {
  event: { data: "calendars", page: "Calendars" },
  reminder: { data: "reminders", page: "Reminders" },
};

/**
 * What Connect says when macOS has not given access: one sentence, because the app's details
 * show the steps and a button to System Settings next to it.
 */
export function deniedSummary(entity: EventKitEntity, status: string): string {
  const { data } = WORDS[entity];
  if (status === "write_only") {
    return `macOS lets KivoBot's Calendar helper add to your ${data} but not read them.`;
  }
  if (status === "restricted") return `This Mac does not let apps use your ${data}.`;
  return `macOS has not let KivoBot's Calendar helper use your ${data}.`;
}

/** What a tool call says when macOS has not given access, for the bot to pass on. */
export function deniedMessage(appName: string, entity: EventKitEntity, status: string): string {
  const { data, page } = WORDS[entity];
  const where = `System Settings, under Privacy & Security, then ${page}`;
  const button = `Apps, then ${appName}, has a button that opens that page.`;
  if (status === "write_only") {
    return `macOS lets KivoBot's Calendar helper add to your ${data} but not read them. In ${where}, give it full access. ${button}`;
  }
  if (status === "restricted") {
    return `This Mac does not let apps use your ${data}. A profile or Screen Time sets this.`;
  }
  return `macOS has not let KivoBot's Calendar helper use your ${data}. Turn it on in ${where}. ${button}`;
}

export class EventKitAppProvider implements AppProvider {
  readonly id: string;
  private readonly tools: MacTool[];
  private readonly listeners = new Set<() => void>();
  private readonly running = new Set<AbortController>();
  /** The path in use. null until the first Connect or tool call decides it. */
  private path:
    | { kind: "eventkit"; binary: string }
    | { kind: "applescript"; fallback: MacAccessFallback }
    | null = null;
  private denied = false;
  /** macOS gave full access during this daemon run. */
  private granted = false;
  /** What `access()` last gave, so a listener hears only of a change it can see. */
  private shown: string | null = null;

  constructor(
    readonly app: MacApp,
    private readonly options: EventKitProviderOptions,
  ) {
    this.id = app.id;
    this.tools = eventKitTools(app);
  }

  access(): MacAccess {
    const access = this.currentAccess();
    this.shown = JSON.stringify(access);
    return access;
  }

  onAccessChanged(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async listTools(): Promise<AppToolDescriptor[]> {
    if (!this.onHelperPath()) return this.options.fallback.listTools();
    return this.tools.map((tool) => ({
      name: tool.name,
      title: tool.title,
      description: tool.description,
      inputSchema: toJsonSchema(tool.input),
      effect: tool.effect,
      ...(tool.alwaysAsk ? { alwaysAsk: true } : {}),
    }));
  }

  async status(): Promise<ProviderStatus> {
    if (!this.onMac()) return this.options.fallback.status();
    const binary = await this.decide({ retry: true });
    if (!binary) return this.options.fallback.status();
    const reply = await this.call(binary, "request_access", {}, this.accessTimeoutMs());
    if (reply.kind === "timeout") {
      return {
        state: "needs_permission",
        message: `macOS is waiting for an answer about your ${WORDS[this.options.entity].data}. Choose Allow in its prompt, then press Connect again.`,
      };
    }
    if (reply.kind !== "result") {
      // The helper was built but does not work. AppleScript still might.
      this.fallBack("helper_failed", describe(reply));
      return this.options.fallback.status();
    }
    const status = String(reply.result.status ?? "unknown");
    if (status !== "granted") {
      this.setDenied(true);
      return { state: "needs_permission", message: deniedSummary(this.options.entity, status) };
    }
    this.granted = true;
    this.setDenied(false);
    return { state: "ready" };
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    options: { signal?: AbortSignal } = {},
  ): Promise<AppCallResult> {
    if (!this.onMac()) return this.options.fallback.callTool(name, args, options);
    const tool = this.tools.find((t) => t.name === name);
    if (!tool)
      throw new AppGatewayError("not_found", `${this.app.name} has no tool named ${name}.`);
    const input = prepareInput(tool, args);
    const binary = await this.decide({ retry: false });
    if (!binary || (!this.granted && !(await this.checkAccess(binary, options.signal)))) {
      return this.options.fallback.callTool(name, args, options);
    }

    const reply = await this.call(
      binary,
      tool.name as HelperOp,
      helperInput(tool, input),
      this.options.callTimeoutMs ?? EVENTKIT_CALL_TIMEOUT_MS,
      options.signal,
    );
    switch (reply.kind) {
      case "result": {
        this.setDenied(false);
        if (check(tool.output, reply.result, "result") !== null) {
          return textResult(
            `${this.app.name} sent back data in a shape KivoBot did not expect.`,
            true,
          );
        }
        const text = JSON.stringify(reply.result, null, 2);
        return {
          isError: false,
          content: [{ type: "text", text }],
          structuredContent: reply.result,
          text,
        };
      }
      case "problem":
        return textResult(reply.message, true);
      case "denied":
        this.granted = false;
        this.setDenied(true);
        throw new AppGatewayError(
          "refused",
          deniedMessage(this.app.name, this.options.entity, reply.status),
        );
      case "timeout":
        throw this.timeoutError(tool);
      case "too_long":
        return textResult(
          `${this.app.name} sent back more than KivoBot reads. Ask for fewer.`,
          true,
        );
      case "failure":
        return textResult(
          reply.message
            ? `${this.app.name} could not do that: ${reply.message.slice(0, 300)}`
            : `${this.app.name} could not do that.`,
          true,
        );
      case "unreadable":
        return textResult(`${this.app.name} sent back something KivoBot could not read.`, true);
      case "broken":
        // The helper on disk changed and could not be built again. Nothing ran.
        this.fallBack("helper_failed", reply.detail);
        return this.options.fallback.callTool(name, args, options);
    }
  }

  /**
   * The approval card's line for changing or deleting an event: its real title from a
   * read-only lookup, and whether the call reaches only one event or every repeat. Null for
   * other tools. It never shows the macOS prompt: without access it names the event by id.
   */
  async describeCall(name: string, args: Record<string, unknown>): Promise<string | null> {
    if (name !== "change_event" && name !== "delete_event") return null;
    const tool = this.tools.find((t) => t.name === name);
    if (!tool || !this.onMac()) return null;
    let input: Record<string, unknown>;
    try {
      input = prepareInput(tool, args);
    } catch {
      return null;
    }
    const lookup = { id: input.id, calendar: input.calendar, occurrence: input.occurrence };
    let found: FoundEvent | null = null;
    try {
      found = this.onHelperPath()
        ? await this.lookUpWithHelper(tool, lookup)
        : await this.lookUpWithAppleScript(lookup);
    } catch {
      found = null;
    }
    return eventCardLine(name, input, found);
  }

  async close(): Promise<void> {
    for (const controller of this.running) controller.abort();
    this.running.clear();
    await this.options.fallback.close();
  }

  // ---- inside ----

  private async lookUpWithHelper(
    tool: MacTool,
    lookup: Record<string, unknown>,
  ): Promise<FoundEvent | null> {
    // After a daemon restart the path is not settled yet: the card may come before any call.
    const binary = await this.decide({ retry: false });
    if (!binary) return this.lookUpWithAppleScript(lookup);
    const timeout = this.options.callTimeoutMs ?? EVENTKIT_CALL_TIMEOUT_MS;
    if (!this.granted) {
      const status = await this.call(binary, "status", {}, timeout);
      if (status.kind !== "result" || status.result.status !== "granted") return null;
      this.granted = true;
    }
    const reply = await this.call(binary, "describe_event", helperInput(tool, lookup), timeout);
    return reply.kind === "result" ? foundIn(reply.result) : null;
  }

  private async lookUpWithAppleScript(lookup: Record<string, unknown>): Promise<FoundEvent | null> {
    const result = await this.options.fallback.lookUp("calendar/describe_event.js", lookup);
    return result ? foundIn(result) : null;
  }

  private onMac(): boolean {
    return (this.options.platform ?? process.platform) === "darwin";
  }

  private onHelperPath(): boolean {
    if (this.path) return this.path.kind === "eventkit";
    return this.options.helper.plan().ok;
  }

  /** Builds the helper if needed and settles the path. Returns the binary, or null for AppleScript. */
  private async decide(options: { retry: boolean }): Promise<string | null> {
    if (this.path?.kind === "eventkit" && !options.retry) return this.path.binary;
    if (this.path?.kind === "applescript" && !options.retry) return null;
    const build = await this.options.helper.prepare(options);
    if (!build.ok) {
      this.fallBack(build.fallback, build.detail);
      return null;
    }
    const changed = this.path?.kind !== "eventkit";
    this.path = { kind: "eventkit", binary: build.binary };
    if (changed) {
      this.options.onPath?.({
        appId: this.id,
        path: "eventkit",
        detail: null,
        ...(build.built ? { ms: build.ms } : {}),
      });
      this.changed();
    }
    return build.binary;
  }

  private fallBack(fallback: MacAccessFallback, detail: string): void {
    const changed = this.path?.kind !== "applescript" || this.path.fallback !== fallback;
    this.path = { kind: "applescript", fallback };
    this.denied = false;
    this.granted = false;
    if (changed) {
      this.options.onPath?.({ appId: this.id, path: "applescript", detail });
      this.changed();
    }
  }

  /**
   * The first tool call of a daemon run: reads the access, and asks macOS if it has not asked.
   * Returns false when the helper does not work, so the call goes to AppleScript. Nothing has
   * changed at that point. Throws when macOS refused.
   */
  private async checkAccess(binary: string, signal?: AbortSignal): Promise<boolean> {
    const timeout = this.options.callTimeoutMs ?? EVENTKIT_CALL_TIMEOUT_MS;
    let reply = await this.call(binary, "status", {}, timeout, signal);
    if (reply.kind === "timeout") {
      // Reading the access shows no prompt, so a timeout here is the helper, not the user.
      throw new AppGatewayError(
        "timeout",
        `KivoBot Calendar helper did not answer within ${Math.round(timeout / 1000)} seconds. Nothing was changed. Try again.`,
      );
    }
    if (reply.kind === "result" && reply.result.status === "not_determined") {
      reply = await this.call(binary, "request_access", {}, this.accessTimeoutMs(), signal);
      if (reply.kind === "timeout") {
        throw new AppGatewayError(
          "timeout",
          `macOS is waiting for the user to answer its prompt about ${WORDS[this.options.entity].data}. Ask the user to choose Allow, then try again.`,
        );
      }
    }
    if (reply.kind !== "result") {
      this.fallBack("helper_failed", describe(reply));
      return false;
    }
    const status = String(reply.result.status ?? "unknown");
    if (status !== "granted") {
      this.setDenied(true);
      throw new AppGatewayError(
        "refused",
        deniedMessage(this.app.name, this.options.entity, status),
      );
    }
    this.granted = true;
    this.setDenied(false);
    return true;
  }

  private async call(
    binary: string,
    op: HelperOp,
    input: Record<string, unknown>,
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<HelperReply> {
    const controller = new AbortController();
    const onAbort = () => controller.abort(signal?.reason);
    if (signal?.aborted) controller.abort(signal.reason);
    signal?.addEventListener("abort", onAbort, { once: true });
    this.running.add(controller);
    try {
      const withEntity =
        op === "status" || op === "request_access" ? { entity: this.options.entity } : input;
      return await this.options.helper.call(binary, op, withEntity, timeoutMs, controller.signal);
    } catch (error) {
      if (controller.signal.aborted) {
        throw new AppGatewayError("refused", `The call to ${this.app.name} was stopped.`);
      }
      throw error;
    } finally {
      this.running.delete(controller);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  private timeoutError(tool: MacTool): AppGatewayError {
    const seconds = Math.round((this.options.callTimeoutMs ?? EVENTKIT_CALL_TIMEOUT_MS) / 1000);
    const parts = [`${this.app.name} did not answer within ${seconds} seconds.`];
    if (tool.effect === "change") {
      parts.push(`The change may still happen. Check ${this.app.name} before you try again.`);
    }
    return new AppGatewayError("timeout", parts.join(" "));
  }

  private accessTimeoutMs(): number {
    return this.options.accessTimeoutMs ?? STATUS_TIMEOUT_MS;
  }

  private setDenied(denied: boolean): void {
    if (this.denied === denied) return;
    this.denied = denied;
    this.changed();
  }

  private currentAccess(): MacAccess {
    if (this.path?.kind === "eventkit") {
      return { path: "eventkit", fallback: null, denied: this.denied };
    }
    if (this.path?.kind === "applescript") {
      return { path: "applescript", fallback: this.path.fallback, denied: false };
    }
    const plan = this.options.helper.plan();
    return plan.ok
      ? { path: "eventkit", fallback: null, denied: false }
      : { path: "applescript", fallback: plan.fallback, denied: false };
  }

  /** Tells the listeners, when the access differs from what `access()` last gave. */
  private changed(): void {
    const now = JSON.stringify(this.currentAccess());
    if (now === this.shown) return;
    this.shown = now;
    for (const listener of this.listeners) listener();
  }
}

function foundIn(result: Record<string, unknown>): FoundEvent | null {
  return typeof result.title === "string"
    ? { title: result.title, repeats: result.repeats === true }
    : null;
}

/** A short reason for the log. */
function describe(reply: HelperReply): string {
  switch (reply.kind) {
    case "failure":
      return reply.message || "failure";
    case "broken":
      return reply.detail;
    case "unreadable":
      return `exit ${reply.exitCode ?? "signal"}${reply.stderr ? `: ${reply.stderr.split("\n")[0]}` : ""}`;
    default:
      return reply.kind;
  }
}

// One bot session on Claude Code: an Agent SDK query() in streaming-input mode.
// Turns go in through the input queue. SDK messages come out through the mapper in map.ts.
// Tool approvals and Claude's questions arrive through canUseTool and wait for the user.

import { randomUUID } from "node:crypto";
import { homedir, userInfo } from "node:os";
import {
  type CanUseTool,
  type PermissionResult,
  type PermissionUpdate,
  type Query,
  query,
  type SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type {
  EngineEvent,
  EngineSession,
  ExitReason,
  SessionContext,
  TurnInput,
} from "@kivobot/engine-kit";
import { redactValue } from "@kivobot/engine-kit/replay";
import { claudeUserMessage } from "./attachments";
import { removeEmptyWritesFolder, type WorkFolderState, workFolderState } from "./leftovers";
import {
  answeredInput,
  approvalRequest,
  ClaudeEventMapper,
  foreignMcp,
  KIVOBOT_SERVER,
  QUESTION_TOOL,
  questionRequest,
} from "./map";
import { buildQueryOptions } from "./options";
import { type ClaudeProcess, createSpawner } from "./spawn";

/** How long openSession waits for Claude Code to answer its first request. */
export const START_TIMEOUT_MS = 60_000;
/** How long dispose lets Claude Code end by itself after its input closes, before the group is killed. */
const CLOSE_GRACE_MS = 2_000;

export interface OpenClaudeSessionInput {
  ctx: SessionContext;
  binaryPath: string;
  version: string | null;
  startTimeoutMs?: number;
  /**
   * Sees every SDK message ("in"), every user message sent and every permission answer ("out").
   * For recording transcripts. Each message is redacted first with redactValue: the session's
   * MCP token, secrets, account fields, and the home path are blanked, and the account's
   * claude.ai connector servers and tools are dropped.
   */
  onMessage?: (dir: "in" | "out", msg: unknown) => void;
}

type Pending =
  | {
      kind: "approval";
      input: Record<string, unknown>;
      suggestions: PermissionUpdate[];
      toolUseID: string | undefined;
      resolve: (result: PermissionResult) => void;
    }
  | {
      kind: "question";
      input: Record<string, unknown>;
      toolUseID: string | undefined;
      resolve: (result: PermissionResult) => void;
    };

export async function openClaudeSession(input: OpenClaudeSessionInput): Promise<ClaudeSession> {
  const session = new ClaudeSession(input);
  await session.start(input.startTimeoutMs ?? START_TIMEOUT_MS);
  return session;
}

export class ClaudeSession implements EngineSession {
  private readonly ctx: SessionContext;
  private readonly mapper: ClaudeEventMapper;
  private readonly inbox = new AsyncQueue<SDKUserMessage>();
  private readonly q: Query;
  private proc: ClaudeProcess | null = null;
  private turn: EventChannel | null = null;
  private readonly pending = new Map<string, Pending>();
  private readonly pumpDone: Promise<void>;
  private gone = false;
  private disposed = false;
  private disposing: Promise<void> | null = null;
  private exitReported = false;
  private started = false;
  private closeReason: ExitReason | null = null;
  private readonly onMessage: (dir: "in" | "out", msg: unknown) => void;
  private readonly workFolder: WorkFolderState;

  constructor(input: OpenClaudeSessionInput) {
    this.ctx = input.ctx;
    this.workFolder = workFolderState(input.ctx.cwd);
    this.onMessage = redactedTap(input.onMessage, input.ctx.mcp.token);
    this.mapper = new ClaudeEventMapper({ cwd: input.ctx.cwd });
    const options = buildQueryOptions({
      ctx: input.ctx,
      binaryPath: input.binaryPath,
      version: input.version,
      canUseTool: this.canUseTool,
      spawn: createSpawner((p) => {
        this.proc = p;
      }),
    });
    this.q = query({ prompt: this.inbox, options });
    this.pumpDone = this.pump();
  }

  /** Waits until Claude Code has answered the SDK's initialize request. */
  async start(timeoutMs: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Claude Code did not start in time.")), timeoutMs);
    });
    const ended = this.pumpDone.then(() => {
      throw new Error("Claude Code stopped while starting.");
    });
    try {
      // The answer holds an `account` key. It is not kept (master plan 7.2).
      await Promise.race([this.q.initializationResult(), timeout, ended]);
      this.started = true;
    } catch (error) {
      await this.dispose();
      throw error instanceof Error ? error : new Error(String(error));
    } finally {
      clearTimeout(timer);
    }
  }

  /** The process group id of the running Claude Code, for the supervisor's records. */
  pgid(): number | null {
    return this.proc?.pgid ?? null;
  }

  engineSessionId(): string | null {
    return this.mapper.engineSessionId();
  }

  async *runTurn(input: TurnInput): AsyncIterable<EngineEvent> {
    if (this.turn) throw new Error("A turn is already running in this session.");
    if (this.gone || this.disposed) {
      yield {
        type: "turn_end",
        status: "failed",
        error: { code: "engine_exited", message: "Claude Code is no longer running." },
      };
      return;
    }
    const channel = new EventChannel();
    this.turn = channel;
    let message: SDKUserMessage;
    try {
      const built = await claudeUserMessage(input, this.ctx.cwd);
      message = built.message;
      if (built.notice) channel.push({ type: "images_not_seen", text: built.notice });
    } catch (error) {
      if (this.turn === channel) this.turn = null;
      yield {
        type: "turn_end",
        status: "failed",
        error: {
          code: "attachment_unreadable",
          message: `Could not read an attachment: ${String(error)}`,
        },
      };
      return;
    }
    this.onMessage("out", message);
    this.inbox.push(message);
    try {
      yield* channel;
    } finally {
      if (this.turn === channel) this.turn = null;
    }
  }

  async respondApproval(
    requestId: string,
    decision: "allow" | "allow_always" | "deny",
    message?: string,
  ): Promise<void> {
    const pending = this.pending.get(requestId);
    if (pending?.kind !== "approval") {
      throw new Error(`No open approval with id ${requestId}.`);
    }
    this.pending.delete(requestId);
    if (decision === "deny") {
      if (pending.toolUseID) this.mapper.markDenied(pending.toolUseID);
      pending.resolve({
        behavior: "deny",
        message: message || "The user denied this.",
        decisionClassification: "user_reject",
      });
      return;
    }
    const result: PermissionResult = {
      behavior: "allow",
      updatedInput: pending.input,
      decisionClassification: decision === "allow_always" ? "user_permanent" : "user_temporary",
    };
    if (decision === "allow_always") result.updatedPermissions = sessionRules(pending.suggestions);
    pending.resolve(result);
  }

  async answerQuestion(requestId: string, answers: Record<string, string[]>): Promise<void> {
    const pending = this.pending.get(requestId);
    if (pending?.kind !== "question") {
      throw new Error(`No open question with id ${requestId}.`);
    }
    this.pending.delete(requestId);
    pending.resolve({
      behavior: "allow",
      updatedInput: answeredInput(pending.input, answers),
      decisionClassification: "user_temporary",
    });
  }

  async interrupt(): Promise<void> {
    if (!this.turn || this.gone || this.disposed) return;
    this.mapper.markInterruptRequested();
    this.denyAllPending("Stopped by the user.", true);
    await this.q.interrupt();
  }

  dispose(): Promise<void> {
    this.disposing ??= this.close();
    return this.disposing;
  }

  // ---- Inside ----

  private async close(): Promise<void> {
    this.disposed = true;
    this.denyAllPending("The session was closed.", true);
    this.inbox.close();
    try {
      this.q.close();
    } catch {
      // Already closed.
    }
    const proc = this.proc;
    if (proc) {
      await Promise.race([proc.exited, Bun.sleep(CLOSE_GRACE_MS)]);
      await proc.killGroup().catch(() => {});
    }
    await Promise.race([this.pumpDone, Bun.sleep(CLOSE_GRACE_MS)]);
    removeEmptyWritesFolder(this.ctx.cwd, this.workFolder);
    this.engineGone(null);
    if (this.started) this.reportExit(this.closeReason ?? { kind: "disposed" });
  }

  /**
   * Claude Code loaded an MCP server other than KivoBot's, such as one of the account's
   * claude.ai connectors. A bot must not see those, so the turn fails and the session closes.
   */
  private refuseForeignMcp(): void {
    const message =
      "Claude Code loaded MCP servers other than KivoBot's, so the session was stopped.";
    this.closeReason = { kind: "error", message };
    this.deliver(this.mapper.endWithoutResult("failed", { code: "foreign_mcp", message }));
    void this.dispose();
  }

  private async pump(): Promise<void> {
    let failure: string | null = null;
    try {
      for await (const msg of this.q) {
        this.onMessage("in", msg);
        const foreign = foreignMcp(msg);
        if (foreign.servers > 0 || foreign.tools > 0) {
          this.refuseForeignMcp();
          break;
        }
        this.deliver(this.mapper.map(msg));
      }
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    this.engineGone(failure);
    if (this.disposed) return;
    // Claude Code ended by itself: a crash, a kill from outside, or a failed start. Its shell
    // and tool children may still run in its group. End them before the exit is reported.
    const exit = this.proc ? await this.proc.exited : null;
    await this.proc?.killGroup().catch(() => {});
    removeEmptyWritesFolder(this.ctx.cwd, this.workFolder);
    if (!this.started) return;
    this.reportExit(
      exit
        ? { kind: "exited", code: exit.code, signal: exit.signal }
        : { kind: "error", message: failure ?? "Claude Code stopped." },
    );
  }

  /** Called once the SDK's message stream has ended. Ends an open turn. */
  private engineGone(failure: string | null): void {
    if (this.gone) return;
    this.gone = true;
    this.denyAllPending("Claude Code stopped.", false);
    if (!this.turn) return;
    const events = this.disposed
      ? this.mapper.endWithoutResult("interrupted")
      : this.mapper.endWithoutResult("failed", {
          code: "engine_exited",
          message: failure
            ? "Claude Code stopped during the turn."
            : "Claude Code ended the session during the turn.",
        });
    this.deliver(events);
  }

  private deliver(events: EngineEvent[]): void {
    for (const event of events) {
      const turn = this.turn;
      if (!turn) return;
      turn.push(event);
      if (event.type === "turn_end") {
        turn.close();
        this.turn = null;
      }
    }
  }

  private reportExit(reason: ExitReason): void {
    if (this.exitReported) return;
    this.exitReported = true;
    this.ctx.onExit(reason);
  }

  private denyAllPending(message: string, interrupt: boolean): void {
    for (const [id, pending] of this.pending) {
      this.pending.delete(id);
      pending.resolve({ behavior: "deny", message, interrupt });
    }
  }

  private readonly canUseTool: CanUseTool = async (toolName, input, options) => {
    const deny = (message: string): PermissionResult => ({ behavior: "deny", message });
    if (this.disposed || this.gone) return deny("The session was closed.");
    if (toolName.startsWith("mcp__")) {
      // KivoBot's own tools never raise a card (4.7). Any other server should not be here at
      // all. If one is, it is refused.
      const ours =
        toolName.startsWith(`mcp__${KIVOBOT_SERVER}__`) &&
        (options.mcpServer === undefined || options.mcpServer.name === KIVOBOT_SERVER);
      return ours
        ? { behavior: "allow", updatedInput: input }
        : deny("Only KivoBot's own tools are available to this bot.");
    }
    if (!this.turn) return deny("No turn is running.");
    const requestId = options.toolUseID ?? randomUUID();
    let card: EngineEvent | null;
    if (toolName === QUESTION_TOOL) {
      card = questionRequest(requestId, input);
      if (!card) return deny("The question had no text.");
    } else {
      card = approvalRequest(
        requestId,
        toolName,
        input,
        {
          toolUseID: options.toolUseID,
          suggestions: options.suggestions,
          decisionReason: options.decisionReason,
          blockedPath: options.blockedPath,
        },
        this.ctx.cwd,
      );
    }
    this.onMessage("in", { canUseTool: { toolName, input, toolUseID: options.toolUseID } });
    return new Promise<PermissionResult>((settle) => {
      const resolve = (result: PermissionResult): void => {
        this.onMessage("out", { canUseToolResult: result });
        settle(result);
      };
      const toolUseID = options.toolUseID;
      this.pending.set(
        requestId,
        toolName === QUESTION_TOOL
          ? { kind: "question", input, toolUseID, resolve }
          : { kind: "approval", input, toolUseID, suggestions: options.suggestions ?? [], resolve },
      );
      options.signal.addEventListener(
        "abort",
        () => {
          if (this.pending.delete(requestId)) resolve(deny("The request was cancelled."));
        },
        { once: true },
      );
      this.deliver([card]);
    });
  };
}

/** Wraps a recording hook so it only ever sees redacted messages. No hook, no work. */
function redactedTap(
  tap: ((dir: "in" | "out", msg: unknown) => void) | undefined,
  token: string,
): (dir: "in" | "out", msg: unknown) => void {
  if (!tap) return () => {};
  let user: string | undefined;
  try {
    user = userInfo().username;
  } catch {
    user = undefined;
  }
  const options = { home: homedir(), user, secrets: [token] };
  return (dir, msg) => tap(dir, redactValue(msg, options));
}

/**
 * The SDK's suggested rules, kept for this session only. Claude Code would otherwise write them
 * into a settings file in the bot's folder. KivoBot keeps its own rule for "Always allow".
 */
export function sessionRules(suggestions: PermissionUpdate[]): PermissionUpdate[] {
  return suggestions.map((s) => ({ ...s, destination: "session" }));
}

export { userMessage } from "./attachments";

/** An async iterable fed by push(), ended by close(). Read once. */
class AsyncQueue<T> implements AsyncIterable<T> {
  private items: T[] = [];
  private waiting: ((r: IteratorResult<T>) => void) | null = null;
  private closed = false;

  push(item: T): void {
    if (this.closed) return;
    if (this.waiting) {
      const wake = this.waiting;
      this.waiting = null;
      wake({ value: item, done: false });
    } else {
      this.items.push(item);
    }
  }

  close(): void {
    this.closed = true;
    if (this.waiting) {
      const wake = this.waiting;
      this.waiting = null;
      wake({ value: undefined, done: true });
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        const item = this.items.shift();
        if (item !== undefined) return Promise.resolve({ value: item, done: false });
        if (this.closed) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => {
          this.waiting = resolve;
        });
      },
      return: () => {
        this.close();
        return Promise.resolve({ value: undefined, done: true });
      },
    };
  }
}

class EventChannel extends AsyncQueue<EngineEvent> {}

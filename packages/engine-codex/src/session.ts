// One bot session on Codex: one `codex app-server` child and one thread.

import type {
  EngineEvent,
  EngineSession,
  ExitReason,
  SessionContext,
  TurnInput,
} from "@kivobot/engine-kit";
import { type AppServer, initialize, type Observer, startAppServer } from "./app-server";
import { codexTurnInput } from "./attachments";
import { discoverUserServers } from "./discover";
import type { RequestId } from "./generated/RequestId";
import type { ListMcpServerStatusParams } from "./generated/v2/ListMcpServerStatusParams";
import type { ListMcpServerStatusResponse } from "./generated/v2/ListMcpServerStatusResponse";
import type { ServerRequestResolvedNotification } from "./generated/v2/ServerRequestResolvedNotification";
import type { ThreadResumeResponse } from "./generated/v2/ThreadResumeResponse";
import type { ThreadStartResponse } from "./generated/v2/ThreadStartResponse";
import type { TurnStartParams } from "./generated/v2/TurnStartParams";
import type { TurnStartResponse } from "./generated/v2/TurnStartResponse";
import {
  approvalReply,
  CodexMapper,
  type PendingRequest,
  questionReply,
  requestIdFor,
} from "./map";
import { RpcRequestError, type ServerReply } from "./rpc";
import type { ServerNameCache } from "./server-cache";
import {
  KIVOBOT_SERVER,
  type ThreadConfigInput,
  threadResumeParams,
  threadStartParams,
} from "./thread-config";

/**
 * The part of Codex's `skills/list` reply this adapter reads (codex-cli 0.170.0
 * `SkillsListResponse`). Typed here so the generated set stays as it is.
 */
interface SkillsListReply {
  data?: Array<{ cwd: string; skills?: Array<{ name: string }> }>;
}

export interface CodexSessionOptions {
  /** The program and any arguments before `app-server`. */
  command: string[];
  observe?: Observer;
  requestTimeoutMs?: number;
  /** The names of the user's MCP servers, kept per binary. */
  serverNames: ServerNameCache;
  /** Where a warning goes. Left out: one line on the daemon's stderr. */
  warn?: CodexWarn;
}

/** A warning from a Codex session: an event name and a few plain fields. Never a secret. */
export type CodexWarn = (event: string, data: Record<string, unknown>) => void;

const warnToStderr: CodexWarn = (event, data) => {
  console.warn(`[kivobot] ${event} ${JSON.stringify(data)}`);
};

/**
 * Why a session did not open when a user server could not be turned off. It names no server:
 * the names are the user's, and the error reaches logs and the UI.
 */
export const SERVERS_NOT_OFF =
  "codex: one of your own MCP servers could not be turned off for this bot, so the session did not open";

/** A user server could not be turned off. A fresh list of names may fix it. */
class ServersNotOff extends Error {
  constructor() {
    super(SERVERS_NOT_OFF);
    this.name = "ServersNotOff";
  }
}

interface ActiveTurn {
  queue: EventQueue;
  turnId: string | null;
  interruptAsked: boolean;
}

export class CodexSession implements EngineSession {
  private server!: AppServer;
  private threadId: string | null = null;
  private readonly mapper = new CodexMapper();
  private turn: ActiveTurn | null = null;
  private readonly pending = new Map<string, PendingRequest>();
  private exitReported = false;
  private disposing = false;
  /** MCP servers Codex started for this thread. Only `kivobot` is expected. */
  readonly startedServers = new Set<string>();

  private constructor(
    private readonly ctx: SessionContext,
    private readonly options: CodexSessionOptions,
    /** The user's servers this thread turns off. */
    private readonly userServerNames: string[],
  ) {}

  /**
   * Opens a session whose app-server turns off every user server from its first thread request.
   * The names come from the cache, or from a separate discovery app-server. Fails closed: when a
   * user server cannot be turned off, or still runs in the thread, the names are listed once
   * more; if that does not help, the session does not open.
   */
  static async open(ctx: SessionContext, options: CodexSessionOptions): Promise<CodexSession> {
    const key = cacheKey(options.command);
    let names = options.serverNames.get(key);
    let fresh = false;
    try {
      if (!names) {
        names = await discover(ctx, options);
        fresh = true;
      }
      for (;;) {
        const session = new CodexSession(ctx, options, names);
        try {
          await session.start();
          return session;
        } catch (error) {
          await session.closeQuietly();
          if (!(error instanceof ServersNotOff) || fresh) throw error;
          names = await discover(ctx, options);
          fresh = true;
        }
      }
    } catch (error) {
      if (error instanceof ServersNotOff) options.serverNames.delete(key);
      const message = error instanceof Error ? error.message : String(error);
      ctx.onExit({ kind: "error", message });
      throw error;
    }
  }

  engineSessionId(): string | null {
    return this.threadId;
  }

  runTurn(input: TurnInput): AsyncIterable<EngineEvent> {
    if (this.turn) throw new Error("codex: a turn is already running in this session");
    const queue = new EventQueue();
    if (!this.threadId || this.server.rpc.closed) {
      queue.push({
        type: "turn_end",
        status: "failed",
        error: { code: "engine_exited", message: "Codex is not running." },
      });
      queue.end();
      return queue;
    }
    const turn: ActiveTurn = { queue, turnId: null, interruptAsked: false };
    this.turn = turn;
    queue.push({ type: "session", engineSessionId: this.threadId });
    void this.startTurn(turn, input);
    return queue;
  }

  async respondApproval(
    requestId: string,
    decision: "allow" | "allow_always" | "deny",
    _message?: string,
  ): Promise<void> {
    // Codex takes no message with a decision.
    const request = this.takePending(requestId);
    if (request.kind === "question") throw new Error(`codex: ${requestId} is a question`);
    this.server.rpc.respond(request.id, approvalReply(request, decision));
  }

  async answerQuestion(requestId: string, answers: Record<string, string[]>): Promise<void> {
    const request = this.takePending(requestId);
    this.server.rpc.respond(request.id, questionReply(request, answers));
  }

  async interrupt(): Promise<void> {
    const turn = this.turn;
    if (!turn) return;
    if (!turn.turnId) {
      // turn/start has not answered yet. Interrupt as soon as it does.
      turn.interruptAsked = true;
      return;
    }
    await this.sendInterrupt(turn.turnId);
  }

  async dispose(): Promise<void> {
    if (this.disposing) return;
    this.disposing = true;
    this.endTurn(this.mapper.abandon("interrupted"));
    this.server.rpc.close("session disposed");
    await this.server.proc.kill();
    this.reportExit({ kind: "disposed" });
  }

  // ---- Start-up ----

  private async start(): Promise<void> {
    this.server = startAppServer({
      command: this.options.command,
      cwd: this.ctx.cwd,
      env: this.ctx.env,
      observe: this.options.observe,
      requestTimeoutMs: this.options.requestTimeoutMs,
      onNotification: (method, params) => this.onNotification(method, params),
      onServerRequest: (id, method, params) => this.onServerRequest(id, method, params),
      onClosed: (code, signal) => this.onClosed(code, signal),
    });
    await initialize(this.server.rpc);
    const codexSkills = await this.listCodexSkills();
    // The first thread request already carries the full deny list.
    const input: ThreadConfigInput = {
      cwd: this.ctx.cwd,
      model: this.ctx.model,
      mode: this.ctx.mode,
      instructions: this.ctx.instructions,
      loadProjectInstructions: this.ctx.loadProjectInstructions,
      mcp: { url: this.ctx.mcp.url, token: this.ctx.mcp.token },
      userServers: this.userServerNames,
      codexSkills,
    };
    this.threadId = await this.openThread(input);
    await this.checkServersOff();
  }

  private async openThread(input: ThreadConfigInput): Promise<string> {
    try {
      if (this.ctx.resumeId) {
        const res: ThreadResumeResponse = await this.server.rpc.request(
          "thread/resume",
          threadResumeParams(this.ctx.resumeId, input),
        );
        return res.thread.id;
      }
      const res: ThreadStartResponse = await this.server.rpc.request(
        "thread/start",
        threadStartParams(input),
      );
      return res.thread.id;
    } catch (error) {
      // Codex refuses `{ enabled: false }` for a name that is not a server it knows: the user
      // removed it, or it is a built-in. Never drop the entry and carry on.
      if (namesUserServer(error)) throw new ServersNotOff();
      throw error;
    }
  }

  /**
   * The names of the skills Codex would load for the bot's folder, from every scope, so the
   * thread can turn each one off. A Codex without `skills/list`, or one whose list fails,
   * gives an empty list and a warning in the log: the skills cannot be turned off by name
   * then. The bundled skills and Codex's skill instructions are still turned off, so no
   * skill is offered to the model.
   */
  private async listCodexSkills(): Promise<string[]> {
    try {
      const res = (await this.server.rpc.request("skills/list", {
        cwds: [this.ctx.cwd],
      })) as SkillsListReply;
      return (res.data ?? []).flatMap((entry) => (entry.skills ?? []).map((skill) => skill.name));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      (this.options.warn ?? warnToStderr)("codex.skills_list_failed", {
        botId: this.ctx.botId,
        message: message.slice(0, 200),
        note: "Skills are not turned off by name. Bundled skills and skill instructions stay off.",
      });
      return [];
    }
  }

  /**
   * Asks Codex which servers this thread has, and fails unless every one but kivobot is
   * turned off. This catches a server added since the names were listed, or one from the
   * project's own Codex config. Listing a thread's servers starts none of them.
   */
  private async checkServersOff(): Promise<void> {
    let cursor: string | null = null;
    for (let page = 0; page < 20; page++) {
      const params: ListMcpServerStatusParams = {
        detail: "toolsAndAuthOnly",
        threadId: this.threadId,
        cursor,
      };
      const res: ListMcpServerStatusResponse = await this.server.rpc.request(
        "mcpServerStatus/list",
        params,
      );
      for (const row of res.data)
        if (row.name !== KIVOBOT_SERVER && row.runtimeStatus !== "disabled")
          throw new ServersNotOff();
      cursor = res.nextCursor;
      if (!cursor) break;
    }
    if ([...this.startedServers].some((name) => name !== KIVOBOT_SERVER)) throw new ServersNotOff();
  }

  /** Stops the app-server of a session that did not open, without reporting an exit. */
  private async closeQuietly(): Promise<void> {
    this.disposing = true;
    this.server?.rpc.close("session did not open");
    await this.server?.proc.kill(2000).catch(() => {});
  }

  // ---- Turns ----

  private async startTurn(turn: ActiveTurn, input: TurnInput): Promise<void> {
    let items: TurnStartParams["input"];
    try {
      const built = await codexTurnInput(input, this.ctx.cwd);
      items = built.items;
      if (built.notice && this.turn === turn) {
        turn.queue.push({ type: "images_not_seen", text: built.notice });
      }
    } catch (error) {
      if (this.turn !== turn) return;
      this.endTurn(
        this.mapper.abandon("failed", {
          code: "attachment_unreadable",
          message: `Could not read an attachment: ${String(error)}`,
        }),
      );
      return;
    }
    if (this.turn !== turn) return;
    const params: TurnStartParams = {
      threadId: this.threadId as string,
      input: items,
      ...(this.ctx.model ? { model: this.ctx.model } : {}),
      ...(this.ctx.effort ? { effort: this.ctx.effort } : {}),
      summary: "auto",
    };
    try {
      const res: TurnStartResponse = await this.server.rpc.request("turn/start", params);
      if (this.turn !== turn) return;
      turn.turnId = res.turn.id;
      if (turn.interruptAsked) await this.sendInterrupt(res.turn.id);
    } catch (error) {
      if (this.turn !== turn) return;
      const message = error instanceof Error ? error.message : String(error);
      this.endTurn(this.mapper.abandon("failed", { code: "engine_error", message }));
    }
  }

  private async sendInterrupt(turnId: string): Promise<void> {
    await this.server.rpc.request("turn/interrupt", { threadId: this.threadId, turnId }, 10_000);
  }

  private onNotification(method: string, params: unknown): void {
    const p = (params ?? {}) as {
      threadId?: string;
      turn?: { id?: string };
      name?: string;
      requestId?: RequestId;
    };
    if (p.threadId !== undefined && p.threadId !== this.threadId) return;
    if (method === "mcpServer/startupStatus/updated" && typeof p.name === "string") {
      this.startedServers.add(p.name);
      // A server the cached list did not have: the user added one. The next session lists again.
      if (p.name !== KIVOBOT_SERVER)
        this.options.serverNames.delete(cacheKey(this.options.command));
    }
    if (method === "serverRequest/resolved") {
      this.pending.delete(requestIdFor((params as ServerRequestResolvedNotification).requestId));
      return;
    }
    const turn = this.turn;
    if (!turn) return;
    // A turn/completed for another turn of this thread is not ours.
    if (method === "turn/completed" && turn.turnId && p.turn?.id && p.turn.id !== turn.turnId)
      return;
    this.emit(this.mapper.notification(method, params));
  }

  private onServerRequest(id: RequestId, method: string, params: unknown): ServerReply | undefined {
    const outcome = this.mapper.serverRequest(id, method, params);
    if (outcome.reply) return outcome.reply;
    if (!outcome.pending) return undefined;
    // A card needs a turn to show in. Without one, the answer is no.
    if (!this.turn) {
      const request = outcome.pending.request;
      return request.kind === "question"
        ? questionReply(request, {})
        : approvalReply(request, "deny");
    }
    this.pending.set(outcome.pending.requestId, outcome.pending.request);
    this.emit(outcome.events);
    return undefined;
  }

  private emit(events: EngineEvent[]): void {
    const turn = this.turn;
    if (!turn) return;
    for (const event of events) {
      turn.queue.push(event);
      if (event.type === "turn_end") {
        this.finishTurn(turn);
        return;
      }
    }
  }

  private endTurn(events: EngineEvent[]): void {
    if (!this.turn) return;
    this.emit(events);
  }

  private finishTurn(turn: ActiveTurn): void {
    turn.queue.end();
    if (this.turn === turn) this.turn = null;
    this.pending.clear();
  }

  private takePending(requestId: string): PendingRequest {
    const request = this.pending.get(requestId);
    if (!request) throw new Error(`codex: no open request ${requestId}`);
    this.pending.delete(requestId);
    return request;
  }

  // ---- Exit ----

  private onClosed(code: number | null, signal: string | null): void {
    if (this.disposing) return;
    const message = this.server.lastStderrLine() || "Codex stopped.";
    this.endTurn(
      this.mapper.abandon("failed", {
        code: "engine_exited",
        message: signal
          ? `Codex stopped (${signal}). ${message}`
          : `Codex exited with code ${code}. ${message}`,
      }),
    );
    this.reportExit({ kind: "exited", code, signal });
  }

  private reportExit(reason: ExitReason): void {
    if (this.exitReported) return;
    this.exitReported = true;
    this.ctx.onExit(reason);
  }
}

/**
 * True when a Codex error is about one of the user's servers: an entry under `mcp_servers`
 * other than kivobot, such as "invalid transport in `mcp_servers.<name>`".
 */
function namesUserServer(error: unknown): boolean {
  if (!(error instanceof RpcRequestError)) return false;
  for (const match of error.rpcError.message.matchAll(/mcp_servers\.([^`.\s]+)/g))
    if (match[1] !== KIVOBOT_SERVER) return true;
  return false;
}

/** One list of user servers for each codex binary. */
function cacheKey(command: string[]): string {
  return command.join("\u0000");
}

/** Lists the user's servers in a separate app-server, and keeps them in the cache. */
async function discover(ctx: SessionContext, options: CodexSessionOptions): Promise<string[]> {
  const names = await discoverUserServers({
    command: options.command,
    cwd: ctx.cwd,
    env: ctx.env,
    observe: options.observe,
    requestTimeoutMs: options.requestTimeoutMs,
  });
  options.serverNames.set(cacheKey(options.command), names);
  return names;
}

/** A queue of events that a consumer reads with `for await`. */
export class EventQueue implements AsyncIterable<EngineEvent> {
  private readonly items: EngineEvent[] = [];
  private waiting: ((result: IteratorResult<EngineEvent>) => void) | null = null;
  private ended = false;

  push(event: EngineEvent): void {
    if (this.ended) return;
    if (this.waiting) {
      const resolve = this.waiting;
      this.waiting = null;
      resolve({ value: event, done: false });
    } else {
      this.items.push(event);
    }
  }

  end(): void {
    this.ended = true;
    if (this.waiting && this.items.length === 0) {
      const resolve = this.waiting;
      this.waiting = null;
      resolve({ value: undefined, done: true });
    }
  }

  [Symbol.asyncIterator](): AsyncIterator<EngineEvent> {
    return {
      next: () => {
        const item = this.items.shift();
        if (item) return Promise.resolve({ value: item, done: false });
        if (this.ended) return Promise.resolve({ value: undefined, done: true });
        return new Promise((resolve) => {
          this.waiting = resolve;
        });
      },
    };
  }
}

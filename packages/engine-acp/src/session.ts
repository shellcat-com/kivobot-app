// One bot session on an ACP agent, through `@agentclientprotocol/sdk` (ACP protocol version 1).
// The agent runs in its own process group. KivoBot advertises no file or terminal
// capabilities, so the agent uses its own tools. ACP messages go through the mapper in map.ts.

import { randomUUID } from "node:crypto";
import { homedir, userInfo } from "node:os";
import {
  type AnyMessage,
  type ClientConnection,
  type ContentBlock,
  client,
  type McpServer,
  type NewSessionResponse,
  PROTOCOL_VERSION,
  RequestError,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionConfigOption,
  type Stream,
} from "@agentclientprotocol/sdk";
import type { RunError } from "@kivobot/contracts";
import type {
  EngineEvent,
  EngineSession,
  ExitReason,
  SessionContext,
  TurnInput,
} from "@kivobot/engine-kit";
import { type EngineProcess, groupAlive, killTree, spawnEngine } from "@kivobot/engine-kit/process";
import { redactValue } from "@kivobot/engine-kit/replay";
import { acpUserPrompt } from "./attachments";
import { AcpEventMapper, requestPaths } from "./map";
import { KIVOBOT_SERVER } from "./opencode/config";
import { DISCOVERY_TIMEOUT_MS, type DiscoverMcp, discoverMcpNames } from "./opencode/discover";
import {
  type ForeignMcpCache,
  foreignServers,
  freePort,
  mcpCacheKey,
  randomPassword,
  readMcpStatus,
} from "./opencode/mcp-check";
import { decidePermission } from "./policy";
import type { AcpPreset, PresetSessionInput } from "./presets";

/** How long openSession waits for the agent to answer `initialize` and open the session. */
export const START_TIMEOUT_MS = 60_000;
/** How long the MCP check may take. */
const MCP_CHECK_TIMEOUT_MS = 5_000;
/** How long dispose waits for the agent to end by itself after its input closes. */
const CLOSE_GRACE_MS = 2_000;
/** ACP's error code for "authentication required". */
const AUTH_REQUIRED = -32000;

export type AcpStartErrorCode =
  | "needs_sign_in"
  | "foreign_mcp"
  | "protocol_version"
  | "start_timeout"
  | "engine_exited"
  | "engine_error";

/** Why a session could not start. `code` is for the UI and the supervisor. */
export class AcpStartError extends Error {
  constructor(
    readonly code: AcpStartErrorCode,
    message: string,
    /** For `foreign_mcp`: the names OpenCode reported. Kept in memory only. */
    readonly foreign: string[] = [],
  ) {
    super(message);
    this.name = "AcpStartError";
  }
}

export interface OpenAcpSessionInput {
  ctx: SessionContext;
  preset: AcpPreset;
  binaryPath: string;
  /** The user's MCP server names, per binary, kept for 10 minutes. */
  foreignMcp: ForeignMcpCache;
  /** Lists the user's MCP server names. Default: a short-lived OpenCode process. For tests. */
  discoverMcp?: DiscoverMcp;
  startTimeoutMs?: number;
  /**
   * Sees every ACP message KivoBot reads ("in") or writes ("out"), for recording
   * transcripts. Each message is redacted first: the MCP token and server password, account
   * fields, and the home path are blanked.
   */
  onMessage?: (dir: "in" | "out", msg: unknown) => void;
}

/**
 * Opens a session. For OpenCode, the user's MCP server names come first: from the cache, or
 * from a discovery run in a separate process when the cache is empty or older than 10
 * minutes. Each one is off in the session's config from the first try. If discovery fails,
 * no session starts. If the session still loads a server other than KivoBot's (one added
 * since, or one from the project's config), it is closed, the name is added, and one more
 * session is opened. If that one has a foreign server too, opening fails.
 */
export async function openAcpSession(input: OpenAcpSessionInput): Promise<AcpSession> {
  const key = input.preset.checksForeignMcp ? mcpCacheKey(input.binaryPath, input.ctx.env) : null;
  let names: string[] = [];
  if (key) {
    const discover = input.discoverMcp ?? discoverMcpNames;
    const found = await input.foreignMcp.resolve(key, () =>
      discover({
        binaryPath: input.binaryPath,
        env: input.ctx.env,
        timeoutMs: DISCOVERY_TIMEOUT_MS,
      }),
    );
    if (found === null) {
      throw new AcpStartError(
        "foreign_mcp",
        `Could not list the MCP servers ${input.preset.label} would load, so no session was started.`,
      );
    }
    names = found;
  }
  for (let attempt = 0; ; attempt++) {
    const session = new AcpSession(input, names);
    try {
      await session.start(input.startTimeoutMs ?? START_TIMEOUT_MS);
      return session;
    } catch (error) {
      const fresh =
        error instanceof AcpStartError && error.code === "foreign_mcp" && key !== null
          ? error.foreign.filter((name) => !names.includes(name))
          : [];
      if (attempt > 0 || fresh.length === 0 || key === null) throw error;
      input.foreignMcp.add(key, fresh);
      names = [...names, ...fresh].sort();
    }
  }
}

type PendingApproval = {
  callId: string | null;
  options: RequestPermissionRequest["options"];
  resolve: (response: RequestPermissionResponse) => void;
};

export class AcpSession implements EngineSession {
  private readonly ctx: SessionContext;
  private readonly preset: AcpPreset;
  private readonly binaryPath: string;
  private readonly mapper: AcpEventMapper;
  private readonly onMessage: (dir: "in" | "out", msg: unknown) => void;
  private readonly port: number | null;
  private readonly serverPassword: string | null;
  private readonly disabledMcp: readonly string[];
  private proc: EngineProcess | null = null;
  private conn: ClientConnection | null = null;
  private sessionId: string | null = null;
  private sessionAnnounced = false;
  private instructionsPending = false;
  /** The agent said in `initialize` that its prompts take images (T37). */
  private acceptsImages = false;
  private turn: EventChannel | null = null;
  private readonly pending = new Map<string, PendingApproval>();
  private started = false;
  private gone = false;
  private disposed = false;
  private disposing: Promise<void> | null = null;
  private exitReported = false;
  private closeReason: ExitReason | null = null;
  private exitInfo: { code: number | null; signal: string | null } | null = null;
  private readonly exitWaiters: Array<() => void> = [];
  private exitHandling: Promise<void> | null = null;

  constructor(input: OpenAcpSessionInput, disabledMcp: readonly string[]) {
    this.ctx = input.ctx;
    this.preset = input.preset;
    this.binaryPath = input.binaryPath;
    this.disabledMcp = disabledMcp;
    this.mapper = new AcpEventMapper({ cwd: input.ctx.cwd });
    this.port = input.preset.checksForeignMcp ? freePort() : null;
    this.serverPassword = input.preset.checksForeignMcp ? randomPassword() : null;
    const secrets = [input.ctx.mcp.token, ...(this.serverPassword ? [this.serverPassword] : [])];
    this.onMessage = redactedTap(input.onMessage, secrets);
  }

  /** The process group id of the agent, for the supervisor's records. */
  pgid(): number | null {
    return this.proc?.pid ?? null;
  }

  engineSessionId(): string | null {
    return this.sessionId;
  }

  /** Starts the agent, answers `initialize`, and opens or loads the session. */
  async start(timeoutMs: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(new AcpStartError("start_timeout", `${this.preset.label} did not start in time.`)),
        timeoutMs,
      );
    });
    const exited = new Promise<never>((_, reject) => {
      this.exitWaiters.push(() =>
        reject(new AcpStartError("engine_exited", `${this.preset.label} stopped while starting.`)),
      );
    });
    try {
      this.spawn();
      await Promise.race([this.handshake(), timeout, exited]);
      this.started = true;
    } catch (error) {
      await this.dispose();
      if (error instanceof AcpStartError) throw error;
      throw new AcpStartError("engine_error", errorText(error));
    } finally {
      clearTimeout(timer);
      exited.catch(() => {});
    }
  }

  async *runTurn(input: TurnInput): AsyncIterable<EngineEvent> {
    if (this.turn) throw new Error("A turn is already running in this session.");
    if (this.gone || this.disposed || !this.conn || !this.sessionId) {
      yield {
        type: "turn_end",
        status: "failed",
        error: { code: "engine_exited", message: `${this.preset.label} is no longer running.` },
      };
      return;
    }
    const channel = new EventChannel();
    this.turn = channel;
    this.mapper.beginTurn();
    if (!this.sessionAnnounced) {
      this.sessionAnnounced = true;
      channel.push({ type: "session", engineSessionId: this.sessionId });
    }
    void this.sendPrompt(input);
    try {
      yield* channel;
    } finally {
      if (this.turn === channel) this.turn = null;
    }
  }

  async respondApproval(
    requestId: string,
    decision: "allow" | "allow_always" | "deny",
    _message?: string,
  ): Promise<void> {
    const pending = this.pending.get(requestId);
    if (!pending) throw new Error(`No open approval with id ${requestId}.`);
    this.pending.delete(requestId);
    if (decision === "deny" && pending.callId) this.mapper.markDenied(pending.callId);
    // "Always allow" goes back to the agent as its own "always" option, which OpenCode keeps
    // in memory for this process only. KivoBot's broker stores the lasting rule (4.6).
    const wanted =
      decision === "deny"
        ? ["reject_once", "reject_always"]
        : decision === "allow_always"
          ? ["allow_always", "allow_once"]
          : ["allow_once"];
    pending.resolve(selectOption(pending.options, wanted));
  }

  async answerQuestion(_requestId: string, _answers: Record<string, string[]>): Promise<void> {
    throw new Error("This agent does not ask questions through KivoBot.");
  }

  async interrupt(): Promise<void> {
    if (!this.turn || this.gone || this.disposed || !this.conn || !this.sessionId) return;
    this.mapper.markInterruptRequested();
    // ACP: the client answers every open permission request with "cancelled" (spec, cancellation).
    this.cancelAllPending();
    await this.conn.agent.notify("session/cancel", { sessionId: this.sessionId }).catch(() => {});
  }

  dispose(): Promise<void> {
    this.disposing ??= this.close();
    return this.disposing;
  }

  // ---- Inside ----

  private spawn(): void {
    const presetInput = {
      ctx: this.ctx,
      disabledMcp: this.disabledMcp,
      port: this.port,
      serverPassword: this.serverPassword,
    };
    const proc = spawnEngine({
      // The user's launch arguments (T40) go between the subcommand and the preset's flags, so
      // a user word cannot become a value of a preset flag, and the preset's flags come last.
      argv: [
        this.binaryPath,
        ...this.preset.subcommand,
        ...(this.ctx.launchArgs ?? []),
        ...this.preset.args(presetInput),
      ],
      cwd: this.ctx.launchCwd ?? this.ctx.cwd,
      env: childEnv(this.ctx.env, this.preset, presetInput),
    });
    this.proc = proc;
    // Registered first, so it runs before any other reaction to the exit.
    proc.exited.then(
      () => {
        const signal = proc.proc.signalCode;
        this.exitInfo = {
          code: signal ? null : proc.proc.exitCode,
          signal: signal ? String(signal) : null,
        };
        this.exitHandling = this.onEngineExit();
      },
      () => {
        this.exitHandling = this.onEngineExit();
      },
    );
    const stream = this.stream(proc);
    this.conn = client({ name: "kivobot" })
      .onNotification("session/update", ({ params }) => {
        if (params.sessionId !== this.sessionId) return;
        this.deliver(this.mapper.mapUpdate(params.update));
      })
      .onRequest("session/request_permission", (context) =>
        this.onPermission(context.params, context.signal),
      )
      .connect(stream);
  }

  /** A JSON-RPC stream over the agent's stdio. Every message passes the recording tap. */
  private stream(proc: EngineProcess): Stream {
    const tap = this.onMessage;
    const lines = proc.lines();
    const readable = new ReadableStream<AnyMessage>({
      async pull(controller) {
        for (;;) {
          const next = await lines.next().catch(() => ({ done: true as const, value: undefined }));
          if (next.done) {
            controller.close();
            return;
          }
          const line = next.value.trim();
          if (!line) continue;
          let msg: AnyMessage;
          try {
            msg = JSON.parse(line) as AnyMessage;
          } catch {
            // Not JSON: a log line on stdout. ACP messages are one JSON object per line.
            continue;
          }
          tap("in", msg);
          controller.enqueue(msg);
          return;
        }
      },
    });
    const writable = new WritableStream<AnyMessage>({
      write(msg) {
        tap("out", msg);
        proc.write(`${JSON.stringify(msg)}\n`);
      },
    });
    return { readable, writable };
  }

  private async handshake(): Promise<void> {
    const conn = this.conn;
    if (!conn) throw new AcpStartError("engine_error", "No connection.");
    const init = await conn.agent.request("initialize", {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: { name: "kivobot", title: "KivoBot", version: "0.0.0" },
    });
    if (init.protocolVersion !== PROTOCOL_VERSION) {
      throw new AcpStartError(
        "protocol_version",
        `${this.preset.label} speaks ACP version ${String(init.protocolVersion)}. KivoBot speaks version ${PROTOCOL_VERSION}.`,
      );
    }
    const caps = init.agentCapabilities ?? {};
    this.acceptsImages = caps.promptCapabilities?.image === true;
    const authMethods = (init.authMethods ?? []).map((m) => m.id);
    const mcpServers = this.mcpServers(caps.mcpCapabilities?.http === true);
    const canLoad = caps.loadSession === true;

    let opened: { sessionId: string; configOptions?: SessionConfigOption[] | null } | null = null;
    if (this.ctx.resumeId && canLoad) {
      opened = await this.withAuth(authMethods, () =>
        conn.agent
          .request("session/load", {
            sessionId: this.ctx.resumeId as string,
            cwd: this.ctx.cwd,
            mcpServers,
          })
          .then((r) => ({
            sessionId: this.ctx.resumeId as string,
            configOptions: r?.configOptions,
          })),
      ).catch((error) => {
        // A session the agent no longer has starts fresh. A sign-in problem does not.
        if (error instanceof AcpStartError) throw error;
        return null;
      });
    }
    if (!opened) {
      const created: NewSessionResponse = await this.withAuth(authMethods, () =>
        conn.agent.request("session/new", { cwd: this.ctx.cwd, mcpServers }),
      );
      opened = created;
    }
    this.sessionId = opened.sessionId;
    this.instructionsPending =
      this.preset.instructionsDelivery === "first_prompt" && this.ctx.instructions.trim() !== "";
    await this.applyConfigOptions(opened.configOptions ?? []);
    await this.checkMcp();
  }

  /** Runs `open`. On "authentication required", authenticates once if the preset allows it. */
  private async withAuth<T>(authMethods: string[], open: () => Promise<T>): Promise<T> {
    try {
      return await open();
    } catch (error) {
      if (!isAuthRequired(error)) throw error;
      const method = this.preset.authMethodId;
      if (method && authMethods.includes(method) && this.conn) {
        await this.conn.agent.request("authenticate", { methodId: method }).catch(() => {});
        try {
          return await open();
        } catch (again) {
          if (!isAuthRequired(again)) throw again;
        }
      }
      throw new AcpStartError(
        "needs_sign_in",
        `${this.preset.label} needs you to sign in. Run ${this.preset.signIn.join(" ")} in Providers.`,
      );
    }
  }

  /** The `mcpServers` list for `session/new`. A preset that takes KivoBot through its own config gets none. */
  private mcpServers(agentTakesHttp: boolean): McpServer[] {
    if (this.preset.mcpDelivery === "config") return [];
    const { url, token, bridgeCommand } = this.ctx.mcp;
    // A probe opens a session with no KivoBot server.
    if (!url) return [];
    if (agentTakesHttp) {
      return [
        {
          type: "http",
          name: KIVOBOT_SERVER,
          url,
          headers: [{ name: "Authorization", value: `Bearer ${token}` }],
        },
      ];
    }
    const [command, ...args] = bridgeCommand;
    if (!command) return [];
    return [
      {
        name: KIVOBOT_SERVER,
        command,
        args,
        env: [
          { name: "KIVOBOT_MCP_URL", value: url },
          { name: "KIVOBOT_MCP_TOKEN", value: token },
        ],
      },
    ];
  }

  /** Sets the model and effort through the session's config options, when it offers them. */
  private async applyConfigOptions(options: SessionConfigOption[]): Promise<void> {
    const conn = this.conn;
    const sessionId = this.sessionId;
    if (!conn || !sessionId) return;
    const set = async (id: string, value: string | null) => {
      if (!value) return;
      const option = options.find((o) => o.id === id && o.type === "select");
      if (option?.type !== "select" || option.currentValue === value) return;
      if (!selectValues(option).includes(value)) return;
      await conn.agent
        .request("session/set_config_option", { sessionId, configId: id, value })
        .catch(() => {});
    };
    await set("model", this.ctx.model);
    await set("effort", this.ctx.effort);
  }

  /** OpenCode only: fails when the session loaded any MCP server other than KivoBot's. */
  private async checkMcp(): Promise<void> {
    if (!this.preset.checksForeignMcp) return;
    const foreign = await this.foreignNow();
    if (foreign === null) {
      throw new AcpStartError(
        "foreign_mcp",
        `Could not check which MCP servers ${this.preset.label} loaded, so the session was stopped.`,
      );
    }
    if (foreign.length > 0) {
      throw new AcpStartError(
        "foreign_mcp",
        `${this.preset.label} loaded MCP servers other than KivoBot's, so the session was stopped.`,
        foreign,
      );
    }
  }

  /** The foreign servers the session has now, or null when the check could not run. */
  private async foreignNow(): Promise<string[] | null> {
    if (this.port === null || this.serverPassword === null) return null;
    const status = await readMcpStatus({
      port: this.port,
      password: this.serverPassword,
      cwd: this.ctx.cwd,
      timeoutMs: MCP_CHECK_TIMEOUT_MS,
    });
    return status ? foreignServers(status) : null;
  }

  private async sendPrompt(input: TurnInput): Promise<void> {
    const conn = this.conn;
    const sessionId = this.sessionId;
    if (!conn || !sessionId) return;
    if (this.preset.checksForeignMcp) {
      const foreign = await this.foreignNow();
      if (foreign === null || foreign.length > 0) {
        this.refuse(
          `${this.preset.label} loaded MCP servers other than KivoBot's, so the session was stopped.`,
        );
        return;
      }
    }
    let user: Awaited<ReturnType<typeof acpUserPrompt>>;
    try {
      user = await acpUserPrompt(input, this.ctx.cwd, this.acceptsImages);
    } catch (error) {
      this.deliver(
        this.mapper.failTurn("failed", {
          code: "attachment_unreadable",
          message: `Could not read an attachment: ${errorText(error)}`,
        }),
      );
      return;
    }
    if (user.notice) this.deliver([{ type: "images_not_seen", text: user.notice }]);
    const prompt: ContentBlock[] = [];
    if (this.instructionsPending) {
      this.instructionsPending = false;
      prompt.push({ type: "text", text: instructionsBlock(this.ctx.instructions) });
    }
    if (input.context) prompt.push({ type: "text", text: input.context });
    prompt.push(...user.blocks);
    try {
      const response = await conn.agent.request("session/prompt", { sessionId, prompt });
      this.deliver(this.mapper.endTurn(response));
    } catch (error) {
      // The connection closes a moment before the process is seen to exit.
      if (!this.disposed && !this.gone && this.proc) {
        await Promise.race([this.proc.exited.catch(() => 0), Bun.sleep(500)]);
      }
      if (this.disposed) {
        this.deliver(this.mapper.failTurn("interrupted"));
      } else if (this.gone) {
        // The exit handler kills the group first, then ends the turn.
        await this.exitHandling;
        this.deliver(this.engineGoneEvents());
      } else {
        this.deliver(
          this.mapper.failTurn("failed", { code: "engine_error", message: errorText(error) }),
        );
      }
    }
  }

  private async onPermission(
    params: RequestPermissionRequest,
    signal: AbortSignal,
  ): Promise<RequestPermissionResponse> {
    const cancelled: RequestPermissionResponse = { outcome: { outcome: "cancelled" } };
    if (this.disposed || this.gone || !this.turn || params.sessionId !== this.sessionId) {
      return cancelled;
    }
    const call = params.toolCall;
    const callId = call.toolCallId ?? null;
    const fromRequest = requestPaths(call.locations, call.rawInput);
    const fromUpdates = callId ? this.mapper.toolPaths(callId) : { paths: [], unresolved: false };
    const paths = [...new Set([...fromRequest.paths, ...fromUpdates.paths])];
    const unresolvedPaths = fromRequest.unresolved || fromUpdates.unresolved;
    const decision = decidePermission({
      mode: this.ctx.mode,
      agentAppliesMode: this.preset.appliesModeItself,
      cwd: this.ctx.cwd,
      call: { kind: call.kind ?? null, title: call.title ?? null, paths, unresolvedPaths },
      ownToolPrefixes: this.preset.ownToolPrefixes,
      foreignToolPrefixes: this.disabledMcp.map((name) => `${name}_`),
    });
    if (decision === "allow") return selectOption(params.options, ["allow_once", "allow_always"]);
    if (decision === "reject") {
      if (callId) this.mapper.markDenied(callId);
      return selectOption(params.options, ["reject_once", "reject_always"]);
    }
    const requestId = randomUUID();
    const answer = new Promise<RequestPermissionResponse>((resolve) => {
      this.pending.set(requestId, { callId, options: params.options, resolve });
    });
    signal.addEventListener(
      "abort",
      () => {
        const open = this.pending.get(requestId);
        if (!open) return;
        this.pending.delete(requestId);
        open.resolve(cancelled);
      },
      { once: true },
    );
    this.deliver(this.mapper.approvalRequest(requestId, params));
    return answer;
  }

  private cancelAllPending(): void {
    for (const [id, pending] of this.pending) {
      this.pending.delete(id);
      pending.resolve({ outcome: { outcome: "cancelled" } });
    }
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

  /** A foreign MCP server showed up during the session. The turn fails and the session closes. */
  private refuse(message: string): void {
    this.closeReason = { kind: "error", message };
    this.deliver(this.mapper.failTurn("failed", { code: "foreign_mcp", message }));
    void this.dispose();
  }

  private engineGoneEvents(): EngineEvent[] {
    const error: RunError = {
      code: "engine_exited",
      message: `${this.preset.label} stopped during the turn.`,
    };
    return this.mapper.failTurn("failed", error);
  }

  /** The agent process ended. Planned in dispose, or by itself. */
  private async onEngineExit(): Promise<void> {
    if (this.gone) return;
    this.gone = true;
    for (const wake of this.exitWaiters.splice(0)) wake();
    this.cancelAllPending();
    if (this.disposed) return;
    // A crash or a kill from outside. Its tool children may still run in its group. End them
    // before the exit is reported.
    await this.killGroup();
    this.deliver(this.engineGoneEvents());
    this.conn?.close();
    if (this.started) {
      const info = this.exitInfo;
      this.reportExit({ kind: "exited", code: info?.code ?? null, signal: info?.signal ?? null });
    }
  }

  private async killGroup(): Promise<void> {
    const proc = this.proc;
    if (!proc) return;
    await proc.kill().catch(() => {});
    // The leader may be gone while its children live on. Its pid stays reserved while
    // anything in its group lives, so a group that still answers holds only what it left.
    if (groupAlive(proc.pid)) await killTree(proc.pid, { ownChild: true }).catch(() => {});
  }

  private async close(): Promise<void> {
    this.disposed = true;
    this.cancelAllPending();
    this.deliver(this.mapper.failTurn("interrupted"));
    this.conn?.close();
    const proc = this.proc;
    if (proc) {
      try {
        const stdin = proc.proc.stdin;
        if (typeof stdin === "object" && stdin !== null) stdin.end();
      } catch {
        // Gone already.
      }
      await Promise.race([proc.exited, Bun.sleep(CLOSE_GRACE_MS)]);
      await this.killGroup();
    }
    this.gone = true;
    if (this.started) this.reportExit(this.closeReason ?? { kind: "disposed" });
  }

  private reportExit(reason: ExitReason): void {
    if (this.exitReported) return;
    this.exitReported = true;
    this.ctx.onExit(reason);
  }
}

/** The agent's environment: the session's, without the preset's dropped variables, plus its own. */
export function childEnv(
  env: Record<string, string>,
  preset: AcpPreset,
  input: PresetSessionInput,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(env)) {
    if (!preset.dropEnv.includes(name)) out[name] = value;
  }
  return { ...out, ...preset.env(input) };
}

/** The bot prompt as a context block, for a preset without a config hook (4.12). */
export function instructionsBlock(instructions: string): string {
  return `<kivobot-instructions>\n${instructions.trim()}\n</kivobot-instructions>`;
}

/** The first option of the wanted kinds, in order. "cancelled" when there is none. */
export function selectOption(
  options: RequestPermissionRequest["options"],
  kinds: string[],
): RequestPermissionResponse {
  for (const kind of kinds) {
    const option = options.find((o) => o.kind === kind);
    if (option) return { outcome: { outcome: "selected", optionId: option.optionId } };
  }
  return { outcome: { outcome: "cancelled" } };
}

function selectValues(option: SessionConfigOption): string[] {
  if (option.type !== "select") return [];
  const values: string[] = [];
  for (const entry of option.options as unknown[]) {
    if (typeof entry !== "object" || entry === null) continue;
    const e = entry as { value?: unknown; options?: unknown };
    if (typeof e.value === "string") values.push(e.value);
    if (Array.isArray(e.options)) {
      for (const inner of e.options as Array<{ value?: unknown }>) {
        if (typeof inner?.value === "string") values.push(inner.value);
      }
    }
  }
  return values;
}

function isAuthRequired(error: unknown): boolean {
  return error instanceof RequestError
    ? error.code === AUTH_REQUIRED
    : typeof error === "object" &&
        error !== null &&
        (error as { code?: unknown }).code === AUTH_REQUIRED;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Wraps a recording hook so it only ever sees redacted messages. No hook, no work. */
function redactedTap(
  tap: ((dir: "in" | "out", msg: unknown) => void) | undefined,
  secrets: string[],
): (dir: "in" | "out", msg: unknown) => void {
  if (!tap) return () => {};
  let user: string | undefined;
  try {
    user = userInfo().username;
  } catch {
    user = undefined;
  }
  const options = { home: homedir(), user, secrets };
  return (dir, msg) => tap(dir, redactValue(msg, options));
}

/** An async iterable fed by push(), ended by close(). Read once. */
class EventChannel implements AsyncIterable<EngineEvent> {
  private items: EngineEvent[] = [];
  private waiting: ((r: IteratorResult<EngineEvent>) => void) | null = null;
  private closed = false;

  push(item: EngineEvent): void {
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

  [Symbol.asyncIterator](): AsyncIterator<EngineEvent> {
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

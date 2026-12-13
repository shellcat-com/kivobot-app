import type {
  AllowScope,
  Answerer,
  Approval,
  ApprovalDecision,
  Attachment,
  Bot,
  BotMessageItem,
  BotState,
  BotStatus,
  Connection,
  HelperRole,
  Item,
  NoteKind,
  PermissionMode,
  Question,
  QuestionAnswers,
  QuestionPrompt,
  ReasoningItem,
  RunError,
  RunHelper,
  RunStatus,
  RunTrigger,
  RunUsage,
  Settings,
  ToolCallItem,
  ToolKind,
} from "@kivobot/contracts";
import type { EngineEvent, EngineSession, ExitReason, TurnAttachment } from "@kivobot/engine-kit";
import type { ApprovalBroker, CardKind, CardOutcome, OpenCard } from "../approvals";
import { CoreError, notFound } from "../errors";
import type { Emit, EventHub } from "../events";
import { newId } from "../ids";
import { type Flags, helperMode, NO_FLAGS, stricterMode } from "../permissions";
import {
  type AdapterRegistry,
  type Clock,
  type CoreStore,
  type Logger,
  type RunRecord,
  type SessionSupport,
  type TimerId,
  toApproval,
  toQuestion,
  toRun,
} from "../ports";
import {
  buildInstructions,
  buildTurnContext,
  EMPTY_MEMORY,
  type MemoryChange,
  type MemorySource,
} from "../prompt";
import { CRASH_CODES, forbidsRetry, RunWatch, SILENCE_MS, type Supervisor } from "../supervisor";
import {
  capGate,
  type GateContext,
  type GateHold,
  MEMORY_GATE,
  memoryGate,
  pausedGate,
  type RunGate,
} from "./gates";
import { type ItemOwner, makeItem, makeNote, previewOf } from "./items";
import {
  endedProgressState,
  mergeProgress,
  PROGRESS_WRITE_MS,
  type ProgressFields,
  type ProgressInput,
} from "./progress";
import { ACTIVE_STATUSES, canTransition, WORKING_STATUSES } from "./transitions";

// The run lifecycle (master plan 4.5 to 4.7, 4.20): one queue per bot, a global cap and a
// list of gates, engine sessions, engine events turned into items and app events, cards
// through the approval broker, the waiting rule, stop, the watchdog, the crash retry, child
// runs for helpers, and recovery after a restart.
// See docs/architecture/runtime.md for the flow from `chat.send` to the stored item.

/** How long `oneShot` waits for its session to close before it answers anyway. */
const ONE_SHOT_CLOSE_MS = 5_000;

export interface TurnExtras {
  lines: string[];
  memoryChanges: MemoryChange[];
}

/**
 * Adds lines to the hidden context block of a run's turn: T11 registers one for late
 * answers, T23 one for mentions, and T25 one for helpers.
 */
export type ContextProvider = (
  run: RunRecord,
  bot: Bot,
  now: number,
) => Partial<TurnExtras> | null | undefined;

/**
 * Adds lines to the end of a bot's standing instructions, such as the skills it may load
 * (M2, T43). Called when the bot's engine session opens. null or [] adds nothing.
 */
export type InstructionSection = (bot: Bot) => string[] | null | undefined;

/**
 * Offered a question from a helper's run first (master plan 4.20). Returning true takes it:
 * the question is stored as `with_bot`, and the handler later answers it with
 * `answerQuestion(id, answers, "bot")` or hands it to the user with `releaseQuestion(id)`.
 * It must not answer inside this call.
 */
export type HelperQuestionHandler = (question: Question, run: RunRecord) => boolean;

/**
 * The session settings of a child run (a helper's). There is no mode: core derives it from
 * the bot's mode and the helper's role, so a helper is never looser than its bot (4.20).
 */
export interface ChildSession {
  connectionId: string;
  model: string | null;
  effort: string | null;
  /** The helper's own short prompt (master plan 4.20). */
  instructions: string;
}

/** What core keeps for a queued child run. */
interface ChildSpec extends ChildSession {
  mode: PermissionMode;
  role: HelperRole;
  mayChangeFiles: boolean;
  /** Set when the run may not start, with the reason. */
  refused: string | null;
}

export interface StartRunInput {
  botId: string;
  /** A child run always has the trigger `helper`. */
  trigger: RunTrigger;
  /** The text sent to the engine. */
  request: string;
  triggerRef?: string | null;
  /** Higher starts first in the bot's queue. */
  priority?: number;
  /** Makes a child run: it skips the bot's queue and opens its own engine session. */
  parentRunId?: string;
  helper?: Omit<RunHelper, "delivered">;
  session?: ChildSession;
  /**
   * M2, T41. The group chat the run works in: its items and cards go there. A child run
   * takes its parent's group and ignores this.
   */
  groupId?: string | null;
  /** M2, T41. The client id of the group message that started it, so a resend makes none. */
  clientId?: string;
}

/**
 * Work done before a bot's own run opens its engine, such as a checkpoint of its workspace
 * (M2, T39). The run waits for it, at most `START_HOOK_MS`. An error is logged and the run
 * goes on. `signal` aborts when the wait ends early: its reason is "timeout" when the run
 * starts without the hook, or "stopped" when the user stopped the run.
 */
export type StartHook = (run: RunRecord, bot: Bot, signal: AbortSignal) => Promise<void> | void;

/** How long a run waits for its start hooks before it starts anyway. */
export const START_HOOK_MS = 30_000;

export interface OrchestratorDeps {
  store: CoreStore;
  clock: Clock;
  hub: EventHub;
  adapters: AdapterRegistry;
  support: SessionSupport;
  log: Logger;
  settings: () => Settings;
  supervisor: Supervisor;
  broker: ApprovalBroker;
  /** Feature flags. A helper in Full auto needs `fullAutoAllowed`. Default: every flag off. */
  flags?: Flags;
  /** The memory files that go into the prompt. Default: none. */
  memory?: MemorySource;
  /** The standing instructions for a bot's session. Default: `buildInstructions` (4.12). */
  instructions?: (bot: Bot) => string;
  /** The hidden context block of one turn. Default: `buildTurnContext` (4.12). */
  turnContext?: (run: RunRecord, bot: Bot, now: number, extras: TurnExtras) => string;
  /** An engine reported its provider's usage limits during a run (M2, T32). */
  onLimits?: (
    connectionId: string,
    limits: Extract<EngineEvent, { type: "limits" }>["limits"],
  ) => void;
  /**
   * The full path of an attachment's stored copy (T37). The daemon joins its data folder and
   * `attachment.path`. Left out, attachments stay in the chat but do not reach the engine.
   */
  attachmentPath?: (attachment: Attachment) => string;
  /** How often streaming text is saved. Default 1,000 ms (master plan 6.3). */
  persistMs?: number;
  /** How long a stopped turn may take to end before its process group is killed. Default 5,000 ms. */
  stopGraceMs?: number;
  /** No engine event for this long marks the bot Blocked. Default 5 minutes. */
  silenceMs?: number;
  /** While memory pressure holds queued runs, how often it is read again. Default 15 s. */
  pressureRecheckMs?: number;
}

type Outcome = {
  status: "completed" | "failed" | "cancelled" | "expired";
  error?: RunError;
};

interface StopIntent {
  outcome: Outcome;
  note: { kind: NoteKind; text: string } | null;
}

const USER_STOP: StopIntent = {
  outcome: { status: "cancelled" },
  note: { kind: "run_stopped", text: "Stopped." },
};
const NEW_MESSAGE_STOP: StopIntent = {
  outcome: { status: "cancelled" },
  note: { kind: "run_stopped", text: "Stopped, because you sent a new message." },
};
const PARENT_STOP: StopIntent = { outcome: { status: "cancelled" }, note: null };

const BLOCKED_ACTIVITY = "No word from the engine for 5 minutes";
const MEMORY_ACTIVITY = "Waiting for memory";
/** Triggers whose cards wait only `backgroundCardMinutes` (master plan 4.6). */
const BACKGROUND_TRIGGERS: readonly RunTrigger[] = ["routine", "peer"];

interface LiveSession {
  /** The bot id for a bot's session, `run:<id>` for a child run's. */
  key: string;
  botId: string;
  sessionId: string;
  connectionId: string;
  workspacePath: string;
  model: string | null;
  /** The model the engine said it runs, once it has. Shown on each run of the session. */
  reportedModel: string | null;
  effort: string | null;
  mode: PermissionMode;
  engine: EngineSession;
  token: string;
  dead: boolean;
  child: boolean;
}

interface Stream<T extends BotMessageItem | ReasoningItem | ToolCallItem> {
  item: T;
  dirty: boolean;
}

interface ActiveRun {
  runId: string;
  botId: string;
  /** M2, T41. The group chat of the run, or of its parent for a helper's run. */
  groupId: string | null;
  parentRunId: string | null;
  isChild: boolean;
  /** The trigger of the run at the top of the chain. A child run takes its parent's. */
  rootTrigger: RunTrigger;
  status: RunStatus;
  session: LiveSession | null;
  text: Stream<BotMessageItem> | null;
  reasoning: Stream<ReasoningItem> | null;
  tools: Map<string, Stream<ToolCallItem>>;
  planItemId: string | null;
  /** Cards the engine waits on: the engine's request id to the card. */
  engineCards: Map<string, { id: string; kind: CardKind }>;
  /** Cards from KivoBot's tools that this run waits on now. */
  heldTools: Map<string, CardKind>;
  /** `markWaiting` calls not yet matched by `markActive`. */
  waitingCount: number;
  stop: StopIntent | null;
  /** Ends the wait for the next engine event, for a stop that took too long or a dead engine. */
  forceEnd: (() => void) | null;
  forcedOutcome: Outcome | null;
  persistTimer: TimerId | null;
  graceTimer: TimerId | null;
  rateLimited: boolean;
  usage: RunUsage | null;
  ended: boolean;
  /** What the run is doing, for the bot's status. */
  state: "thinking" | "working";
  activity: string | null;
  /** The run's progress line from `progress_update` (T52b). Its text wins over `activity`. */
  progress: ProgressLine | null;
  watch: RunWatch;
  /** A tool call of a kind that forbids a retry started in this attempt. */
  riskyTool: boolean;
  /** Ends the wait for the start hooks (T39). Set only while they run. */
  startAbort: AbortController | null;
  attempt: number;
  /** For a child run: the model, or the provider when the model is not set. */
  label: string;
  title: string;
}

/** A run's progress item and the report that waits for the next write (T52b). */
interface ProgressLine {
  item: Extract<Item, { kind: "progress" }>;
  lastWriteAt: number;
  pending: ProgressFields | null;
  timer: TimerId | null;
}

export class Orchestrator {
  private readonly store: CoreStore;
  private readonly clock: Clock;
  private readonly hub: EventHub;
  private readonly supervisor: Supervisor;
  private readonly broker: ApprovalBroker;
  private readonly active = new Map<string, ActiveRun>();
  private readonly activeByBot = new Map<string, ActiveRun>();
  private readonly sessions = new Map<string, LiveSession>();
  private readonly childSessions = new Map<string, ChildSpec>();
  private readonly waiters = new Map<string, Array<() => void>>();
  private readonly lastItemAt = new Map<string, number>();
  /** What a bot shows when nothing of it runs: done, error, or idle. */
  private readonly restState = new Map<string, BotState>();
  private readonly gates: RunGate[];
  private readonly providers: ContextProvider[] = [];
  private readonly sections: InstructionSection[] = [];
  /** Bots whose standing instructions changed since their live session opened (T43). */
  private readonly staleInstructions = new Set<string>();
  private readonly startHooks: StartHook[] = [];
  private readonly needsYouSources: Array<(botId: string) => boolean> = [];
  private helperQuestions: HelperQuestionHandler | null = null;
  private memoryHeld = new Set<string>();
  private pressureTimer: TimerId | null = null;
  private closed = false;

  constructor(private readonly deps: OrchestratorDeps) {
    this.store = deps.store;
    this.clock = deps.clock;
    this.hub = deps.hub;
    this.supervisor = deps.supervisor;
    this.broker = deps.broker;
    this.broker.onExpire = (card) => this.onCardExpired(card);
    this.gates = [pausedGate, capGate, memoryGate(() => this.supervisor.pressureHigh())];
  }

  // ---- extension points ----

  /** Adds a gate to the check that decides whether a queued run may start. */
  addGate(gate: RunGate): () => void {
    this.gates.push(gate);
    return () => {
      const index = this.gates.indexOf(gate);
      if (index >= 0) this.gates.splice(index, 1);
    };
  }

  /** Adds work that a bot's own run waits for before its engine starts (M2, T39). */
  addStartHook(hook: StartHook): () => void {
    this.startHooks.push(hook);
    return () => {
      const index = this.startHooks.indexOf(hook);
      if (index >= 0) this.startHooks.splice(index, 1);
    };
  }

  /**
   * Adds a reason a bot needs the user besides its open cards, such as a run held by a
   * spending limit (T39). Call `refreshStatus` when its answer changes.
   */
  addNeedsYouSource(source: (botId: string) => boolean): () => void {
    this.needsYouSources.push(source);
    return () => {
      const index = this.needsYouSources.indexOf(source);
      if (index >= 0) this.needsYouSources.splice(index, 1);
    };
  }

  /** Works out the bot's status again and tells every page. */
  refreshStatus(botId: string): void {
    const now = this.clock.now();
    this.hub.commit((emit) => this.refreshBot(botId, emit, now));
  }

  /** Adds lines to each turn's context block. */
  addContextProvider(provider: ContextProvider): () => void {
    this.providers.push(provider);
    return () => {
      const index = this.providers.indexOf(provider);
      if (index >= 0) this.providers.splice(index, 1);
    };
  }

  /**
   * Adds lines to the end of each bot's standing instructions (M2, T43), after the default or
   * injected ones. They apply to sessions opened after this call; `instructionsChanged` makes
   * a bot's next turn open one.
   */
  addInstructionSection(section: InstructionSection): () => void {
    this.sections.push(section);
    return () => {
      const index = this.sections.indexOf(section);
      if (index >= 0) this.sections.splice(index, 1);
    };
  }

  /**
   * The bot reports what it is doing (`progress_update`, M2 T52b). The run's one progress
   * item is added on the first report and updated in place after that, at most once a
   * second: a report that comes sooner waits, and a later one takes its place. The text is
   * the bot's activity until the run ends. Returns the line as it stands with this report,
   * or null when the run is not active. Throws a plain message on bad input.
   */
  reportProgress(runId: string, input: ProgressInput): ProgressFields | null {
    const active = this.active.get(runId);
    if (!active || active.ended) return null;
    const line = active.progress;
    const fields = mergeProgress(input, line ? (line.pending ?? line.item) : null);
    const now = this.clock.now();
    if (!line) {
      const item = this.newItem("progress", this.owner(active), { ...fields, state: "active" });
      active.progress = { item, lastWriteAt: now, pending: null, timer: null };
      this.hub.commit((emit) => {
        this.store.items.insert(item);
        emit({ type: "item.added", item });
        this.refreshBot(active.botId, emit, now);
      });
      return fields;
    }
    line.pending = fields;
    const wait = line.lastWriteAt + PROGRESS_WRITE_MS - now;
    if (wait <= 0) this.writeProgress(active);
    else if (line.timer === null) {
      line.timer = this.clock.setTimeout(() => {
        line.timer = null;
        if (!active.ended) this.writeProgress(active);
      }, wait);
    }
    return fields;
  }

  /** Writes the waiting progress report, if any, and shows its text as the activity. */
  private writeProgress(active: ActiveRun): void {
    const line = active.progress;
    if (!line?.pending) return;
    const now = this.clock.now();
    line.item = { ...line.item, ...line.pending, updatedAt: iso(now) };
    line.pending = null;
    line.lastWriteAt = now;
    const item = line.item;
    this.hub.commit((emit) => {
      this.store.items.update(item);
      emit({ type: "item.updated", item });
      this.refreshBot(active.botId, emit, now);
    });
  }

  /** At the run's end the progress line reads finished or stopped, with its last report. */
  private endProgress(active: ActiveRun, status: RunStatus, emit: Emit, now: number): void {
    const line = active.progress;
    if (!line) return;
    if (line.timer !== null) this.clock.clearTimeout(line.timer);
    line.timer = null;
    line.item = {
      ...line.item,
      ...(line.pending ?? {}),
      state: endedProgressState(status),
      updatedAt: iso(now),
    };
    line.pending = null;
    this.store.items.update(line.item);
    emit({ type: "item.updated", item: line.item });
    active.progress = null;
  }

  /**
   * A bot's standing instructions changed, such as the skills it may load (M2, T43). Its live
   * session is not reused: an idle one closes now, and a busy one is replaced when the bot's
   * next run starts. That run opens a session (resuming the conversation) with the new
   * instructions.
   */
  instructionsChanged(botId: string): void {
    if (!this.sessions.has(botId)) return;
    this.staleInstructions.add(botId);
    if (!this.activeByBot.has(botId)) void this.closeSession(botId, null);
  }

  /** The handler that a helper's question is offered to first (T25). */
  setHelperQuestionHandler(handler: HelperQuestionHandler | null): void {
    this.helperQuestions = handler;
  }

  // ---- the queue ----

  /**
   * Stores the user's message and a queued run, then starts it when it may. A message sent
   * while the bot waits on a card cancels that card and runs next (master plan 4.5). Open
   * questions from KivoBot's tools that no run waits on are cancelled; such approvals stay
   * (the waiting rule in 4.7).
   */
  send(input: {
    botId: string;
    text: string;
    clientId: string;
    sendNow?: boolean;
    /** Stored by the daemon for this bot (T37). They go to the engine with the text. */
    attachments?: Attachment[];
  }): {
    item: Item;
    run: RunRecord;
  } {
    const bot = this.store.bots.get(input.botId);
    if (!bot) throw notFound("That bot");
    const existing = this.store.runs.findByClientId(bot.id, input.clientId);
    if (existing) {
      const item = existing.triggerRef ? this.store.items.get(existing.triggerRef) : null;
      if (item) return { item, run: existing };
    }

    const now = this.clock.now();
    const active = this.activeByBot.get(bot.id) ?? null;
    // Only a run in the bot's own chat gives way to this message. A run in a group chat is
    // another conversation, and goes on (M2, T41).
    const main = active !== null && active.groupId === null ? active : null;
    const cancelsCard = main !== null && !main.stop && this.waitsOnCard(main);
    const runId = newId(now);
    const run: RunRecord = {
      id: runId,
      botId: bot.id,
      sessionId: null,
      trigger: "user",
      triggerRef: null,
      status: "queued",
      model: bot.model,
      effort: bot.effort,
      permissionMode: bot.permissionMode,
      error: null,
      usage: null,
      queuedAt: iso(now),
      startedAt: null,
      endedAt: null,
      parentRunId: null,
      helper: null,
      request: input.text,
      connectionId: null,
      priority: input.sendNow || cancelsCard ? 1 : 0,
      attempt: 0,
      clientId: input.clientId,
    };
    const startsNow =
      active === null && this.store.runs.listQueued(bot.id).length === 0 && !this.firstHold(run);
    const session = this.store.sessions.current(bot.id, "bot");
    const item = this.newItem(
      "user_message",
      { botId: bot.id, runId, sessionId: session?.id ?? null },
      {
        text: input.text,
        queued: !startsNow,
        ...(input.attachments?.length ? { attachments: input.attachments } : {}),
      },
    );
    run.triggerRef = item.id;

    const settled: Array<[OpenCard, CardOutcome]> = [];
    this.hub.commit((emit) => {
      this.store.items.insert(item);
      this.store.runs.insert(run);
      emit({ type: "item.added", item });
      emit({ type: "run.updated", run: toRun(run) });
      settled.push(...this.closeOpenQuestions(emit, bot.id, null));
      this.refreshBot(bot.id, emit, now, true);
    });
    for (const [card, outcome] of settled) card.settle(outcome);

    if (main && input.sendNow) this.stopRun(main.runId);
    else if (main && cancelsCard) this.stopRun(main.runId, NEW_MESSAGE_STOP);
    this.pump();
    return { item: this.store.items.get(item.id) ?? item, run: this.store.runs.get(runId) ?? run };
  }

  /**
   * A new user message to the bot in a group chat (M2, T41), before its run is queued. As in
   * the bot's own chat, but only within that group: its open questions from KivoBot's tools
   * are cancelled, and a run of the bot in the same group that waits on a card stops. Returns
   * the new run's priority, and a call to make once the run is queued.
   */
  groupMessage(botId: string, groupId: string): { priority: number; queued: () => void } {
    const active = this.activeByBot.get(botId) ?? null;
    const main = active !== null && active.groupId === groupId ? active : null;
    const cancelsCard = main !== null && !main.stop && this.waitsOnCard(main);
    return {
      priority: cancelsCard ? 1 : 0,
      queued: () => {
        const now = this.clock.now();
        const settled = this.hub.commit((emit) => {
          const closed = this.closeOpenQuestions(emit, botId, groupId);
          if (closed.length > 0) this.refreshBot(botId, emit, now);
          return closed;
        });
        for (const [card, outcome] of settled) card.settle(outcome);
        if (main && cancelsCard) this.stopRun(main.runId, NEW_MESSAGE_STOP);
      },
    };
  }

  /**
   * Closes the bot's open questions from KivoBot's tools that no run waits on, in one
   * conversation: the bot's own chat (`groupId` null) or one group chat.
   */
  private closeOpenQuestions(
    emit: Emit,
    botId: string,
    groupId: string | null,
  ): Array<[OpenCard, CardOutcome]> {
    const settled: Array<[OpenCard, CardOutcome]> = [];
    for (const card of this.broker.cardsOf(botId)) {
      if (card.source !== "tool" || card.held || card.kind !== "question") continue;
      if (card.status !== "pending" || card.groupId !== groupId) continue;
      const closed = this.broker.close(emit, card.id, "cancelled");
      if (closed) settled.push([closed, { status: "cancelled" }]);
    }
    return settled;
  }

  /**
   * Queues a run that is not a chat message: a routine, a bot's request, a reply, a
   * hand-off, or a helper. A child run (with `parentRunId`) skips its bot's queue and runs
   * on an engine session of its own with the settings in `session` (master plan 4.20).
   */
  startRun(input: StartRunInput): RunRecord {
    const bot = this.store.bots.get(input.botId);
    if (!bot) throw notFound("That bot");
    const child = input.parentRunId !== undefined;
    if (child) {
      const parent = this.store.runs.get(input.parentRunId ?? "");
      if (!parent) throw notFound("The parent run");
      if (parent.botId !== bot.id)
        throw new CoreError("invalid", "A child run belongs to its parent's bot.");
      if (!input.session || !input.helper)
        throw new CoreError(
          "invalid",
          "A child run needs its session settings and helper details.",
        );
    } else if (input.trigger === "helper") {
      throw new CoreError("invalid", "A helper's run needs a parent run.");
    }
    const now = this.clock.now();
    // A late reply or a helper's result for a group that is gone, or that the bot has left,
    // goes to the bot's own chat (M2, T41).
    const groupId =
      !child &&
      input.groupId &&
      this.store.groups.get(input.groupId)?.memberIds.includes(bot.id) === true
        ? input.groupId
        : null;
    const spec: ChildSpec | null =
      child && input.session && input.helper
        ? {
            connectionId: input.session.connectionId,
            model: input.session.model,
            effort: input.session.effort,
            instructions: input.session.instructions,
            role: input.helper.role,
            mayChangeFiles: input.helper.mayChangeFiles,
            mode: "read_only",
            refused: null,
          }
        : null;
    if (spec) {
      // Any mode a caller passes is ignored: the helper's mode comes from its bot (4.20).
      const decided = this.childMode(bot, spec);
      if (typeof decided !== "string") throw new CoreError("invalid", decided.refused);
      spec.mode = decided;
    }
    const run: RunRecord = {
      id: newId(now),
      botId: bot.id,
      sessionId: null,
      trigger: child ? "helper" : input.trigger,
      triggerRef: input.triggerRef ?? null,
      status: "queued",
      model: spec ? spec.model : bot.model,
      effort: spec ? spec.effort : bot.effort,
      permissionMode: spec ? spec.mode : bot.permissionMode,
      error: null,
      usage: null,
      queuedAt: iso(now),
      startedAt: null,
      endedAt: null,
      parentRunId: input.parentRunId ?? null,
      helper: child && input.helper ? { ...input.helper, delivered: false } : null,
      request: input.request,
      connectionId: spec ? spec.connectionId : null,
      priority: input.priority ?? 0,
      attempt: 0,
      clientId: input.clientId ?? null,
      ...(groupId ? { groupId } : {}),
    };
    if (spec) this.childSessions.set(run.id, spec);
    this.hub.commit((emit) => {
      this.store.runs.insert(run);
      emit({ type: "run.updated", run: toRun(run) });
    });
    this.pump();
    return this.store.runs.get(run.id) ?? run;
  }

  /** Starts queued runs while the gates let them: oldest bot first, one run per bot. */
  pump(): void {
    if (this.closed) return;
    let running = this.countRunning();
    const seen = new Set<string>();
    const held = new Set<string>();
    for (const queued of this.store.runs.listByStatus(["queued"])) {
      if (queued.parentRunId === null) {
        if (seen.has(queued.botId)) continue;
        seen.add(queued.botId);
        if (this.activeByBot.has(queued.botId)) continue;
        // The bot's queued runs in order. A run whose hold is its own (a paused group, T41)
        // lets the next one go; any other hold keeps the bot waiting, as before.
        let stopScan = false;
        for (const next of this.store.runs.listQueued(queued.botId)) {
          if (next.parentRunId !== null) continue;
          const hold = this.firstHold(next, running);
          if (!hold) {
            if (this.start(next)) running++;
            break;
          }
          if (hold.gate === MEMORY_GATE) held.add(next.botId);
          if (hold.hold.all) stopScan = true;
          if (!hold.hold.thisRunOnly) break;
        }
        if (stopScan) break;
        continue;
      }
      const next = queued;
      const hold = this.firstHold(next, running);
      if (hold) {
        if (hold.gate === MEMORY_GATE) held.add(next.botId);
        if (hold.hold.all) break;
        continue;
      }
      if (this.start(next)) running++;
    }
    this.setMemoryHold(held);
  }

  private firstHold(
    run: RunRecord,
    running = this.countRunning(),
  ): { gate: string; hold: GateHold } | null {
    const ctx: GateContext = {
      settings: this.deps.settings(),
      running,
      opensEngine: this.opensEngine(run),
      isChild: run.parentRunId !== null,
    };
    for (const gate of this.gates) {
      const hold = gate.check(run, ctx);
      if (hold) return { gate: gate.name, hold };
    }
    return null;
  }

  /** True when starting the run would start an engine process. */
  private opensEngine(run: RunRecord): boolean {
    if (run.parentRunId !== null) return true;
    const bot = this.store.bots.get(run.botId);
    return !bot || !this.reusable(this.sessions.get(bot.id), bot);
  }

  /** Memory pressure holds these bots' next runs: idle sessions stop, the user is told. */
  private setMemoryHold(bots: Set<string>): void {
    const before = this.memoryHeld;
    this.memoryHeld = bots;
    if (bots.size > 0) {
      if (before.size === 0) {
        this.deps.log.warn("runs.memory_hold", { bots: bots.size });
        for (const live of [...this.sessions.values()]) {
          if (!live.child && !this.activeByBot.has(live.botId))
            void this.closeSession(live.botId, null);
        }
        this.hub.commit((emit) =>
          emit({
            type: "notice",
            level: "warning",
            text: "Waiting for memory. Queued work starts when the Mac has more free memory.",
          }),
        );
      }
      if (this.pressureTimer === null) {
        this.pressureTimer = this.clock.setTimeout(() => {
          this.pressureTimer = null;
          this.supervisor.refreshPressure();
          this.pump();
        }, this.deps.pressureRecheckMs ?? 15_000);
      }
    } else if (this.pressureTimer !== null) {
      this.clock.clearTimeout(this.pressureTimer);
      this.pressureTimer = null;
    }
    const changed = [...before, ...bots].filter((id) => before.has(id) !== bots.has(id));
    if (changed.length > 0) {
      const now = this.clock.now();
      this.hub.commit((emit) => {
        for (const botId of new Set(changed)) this.refreshBot(botId, emit, now);
      });
    }
  }

  /** Runs that hold a slot and runs still queued, for `app.doctor`. */
  queueState(): { active: number; queued: number } {
    return {
      active: this.countRunning(),
      queued: this.store.runs.listByStatus(["queued"]).length,
    };
  }

  /** Runs that are active, helpers included. */
  activeCount(): number {
    return this.active.size;
  }

  /** True while the bot has an active run of its own (not counting helpers). */
  isActive(botId: string): boolean {
    return this.activeByBot.has(botId);
  }

  /** Resolves when the run has ended. For tests and for the daemon's shutdown. */
  whenEnded(runId: string): Promise<void> {
    const run = this.store.runs.get(runId);
    if (!run || (run.status !== "queued" && !ACTIVE_STATUSES.includes(run.status)))
      return Promise.resolve();
    return new Promise((resolve) => {
      const list = this.waiters.get(runId) ?? [];
      list.push(resolve);
      this.waiters.set(runId, list);
    });
  }

  /** `runs.runAgain`: queues the same request once more. A helper's run cannot be run again. */
  runAgain(runId: string): RunRecord {
    const record = this.store.runs.get(runId);
    if (!record) throw notFound("That run");
    if (record.trigger === "helper" || record.parentRunId !== null)
      throw new CoreError("conflict", "A helper's run cannot be run again.");
    if (record.status === "queued" || ACTIVE_STATUSES.includes(record.status)) {
      throw new CoreError("conflict", "This run has not ended yet.");
    }
    const now = this.clock.now();
    const run: RunRecord = {
      ...record,
      id: newId(now),
      sessionId: null,
      status: "queued",
      error: null,
      usage: null,
      queuedAt: iso(now),
      startedAt: null,
      endedAt: null,
      connectionId: null,
      priority: 0,
      attempt: 0,
      clientId: null,
    };
    this.hub.commit((emit) => {
      this.store.runs.insert(run);
      emit({ type: "run.updated", run: toRun(run) });
    });
    this.pump();
    return this.store.runs.get(run.id) ?? run;
  }

  // ---- waiting (master plan 4.5 and 4.7) ----

  /**
   * The run waits for a helper, another bot, or the user, so it stops counting toward the
   * cap and its watchdog pauses. Returns false when the run is not active.
   */
  markWaiting(runId: string): boolean {
    const active = this.active.get(runId);
    if (!active || active.ended) return false;
    active.waitingCount++;
    const now = this.clock.now();
    this.hub.commit((emit) => {
      this.syncRunStatus(active, emit);
      this.refreshBot(active.botId, emit, now);
    });
    this.pump();
    return true;
  }

  /**
   * The run continues at once, even above the cap. No new run starts until the count is
   * under the cap again. When no wait is left, the run also stops waiting on the cards of
   * KivoBot's tools: they stay open (the waiting rule in 4.7).
   */
  markActive(runId: string): boolean {
    const active = this.active.get(runId);
    if (!active || active.ended) return false;
    active.waitingCount = Math.max(0, active.waitingCount - 1);
    if (active.waitingCount === 0) {
      for (const cardId of active.heldTools.keys()) this.broker.detach(cardId);
      active.heldTools.clear();
    }
    const now = this.clock.now();
    this.hub.commit((emit) => {
      this.syncRunStatus(active, emit);
      this.refreshBot(active.botId, emit, now);
    });
    return true;
  }

  /** A tool stops waiting on one of its cards. The card stays open. */
  releaseCard(cardId: string): void {
    const card = this.broker.get(cardId);
    if (!card) return;
    this.broker.detach(cardId);
    const active = this.active.get(card.runId);
    if (!active?.heldTools.delete(cardId)) return;
    const now = this.clock.now();
    this.hub.commit((emit) => {
      this.syncRunStatus(active, emit);
      this.refreshBot(active.botId, emit, now);
    });
  }

  // ---- stopping ----

  /**
   * Stops one run and its child runs. A queued run is cancelled at once. An active one is
   * asked to interrupt; after the grace period its process group is killed. The session id
   * is kept. Returns false when there is nothing to stop.
   */
  stopRun(runId: string, intent: StopIntent = USER_STOP): boolean {
    const active = this.active.get(runId);
    if (!active) {
      const record = this.store.runs.get(runId);
      if (record?.status !== "queued") return false;
      const now = this.clock.now();
      this.hub.commit((emit) => {
        const run: RunRecord = { ...record, status: "cancelled", endedAt: iso(now) };
        this.store.runs.update(run);
        emit({ type: "run.updated", run: toRun(run) });
        this.unqueueItem(record, emit, now, false);
      });
      this.childSessions.delete(runId);
      this.release(runId);
      return true;
    }
    if (active.stop) return true;
    active.stop = intent;
    // A run still waiting for its checkpoint stops waiting at once.
    active.startAbort?.abort("stopped");
    this.stopChildren(runId);
    this.cancelHeldCards(active);
    const session = active.session;
    if (session) {
      session.engine.interrupt().catch((error) => {
        this.deps.log.warn("run.interrupt_failed", { runId, message: messageOf(error) });
      });
    }
    active.graceTimer = this.clock.setTimeout(() => {
      if (active.ended) return;
      this.deps.log.warn("run.stop_timeout", { runId });
      if (active.session) {
        this.supervisor.killTracked(active.session.sessionId);
        void this.disposeSession(active.session);
      }
      active.forcedOutcome = active.stop?.outcome ?? { status: "cancelled" };
      active.forceEnd?.();
      this.finish(active, active.forcedOutcome);
    }, this.deps.stopGraceMs ?? 5_000);
    return true;
  }

  /** Stops the bot's active run, if it has one. */
  stopBot(botId: string): boolean {
    const active = this.activeByBot.get(botId);
    return active ? this.stopRun(active.runId) : false;
  }

  /**
   * Stops every run of a group chat, queued ones first so none starts in the gap (M2, T41).
   * A helper's run stops with its parent. Returns how many runs were stopped.
   */
  stopGroup(groupId: string): number {
    let stopped = 0;
    const ofGroup = (run: RunRecord) =>
      run.parentRunId === null && this.originGroup(run) === groupId;
    for (const run of this.store.runs.listByStatus(["queued"])) {
      if (ofGroup(run) && this.stopRun(run.id)) stopped++;
    }
    for (const active of [...this.active.values()]) {
      if (active.isChild) continue;
      const record = this.store.runs.get(active.runId);
      if (record && ofGroup(record) && this.stopRun(active.runId)) stopped++;
    }
    return stopped;
  }

  /**
   * The group a run works for: its own, or, for a bot asked with team_ask from a group run
   * that is not in the group, the asking run's (M2, T41).
   */
  private originGroup(run: RunRecord): string | null {
    let current: RunRecord | null = run;
    for (let depth = 0; depth < 8 && current; depth++) {
      if (current.groupId) return current.groupId;
      if (current.trigger !== "peer" || !current.triggerRef) return null;
      const ask = this.store.teamMessages.get(current.triggerRef);
      current = ask?.fromRunId ? this.store.runs.get(ask.fromRunId) : null;
    }
    return null;
  }

  /** The group chat a run works in, or its parent's for a helper's run (M2, T41). */
  groupOf(runId: string): string | null {
    const active = this.active.get(runId);
    if (active) return active.groupId;
    const record = this.store.runs.get(runId);
    return record ? this.rootGroup(record) : null;
  }

  /** Stops every active run, helpers included. Returns how many there were (`app.stopAll`). */
  stopAll(): number {
    const runs = [...this.active.values()];
    for (const run of runs) this.stopRun(run.runId);
    return runs.length;
  }

  /** For a bot that is being deleted: every run of it ends, and its cards are dropped. */
  async endBot(botId: string): Promise<void> {
    const runs = this.store.runs
      .listByStatus(["queued", ...ACTIVE_STATUSES])
      .filter((r) => r.botId === botId);
    for (const run of runs) this.stopRun(run.id, PARENT_STOP);
    await Promise.all(runs.map((r) => this.whenEnded(r.id)));
    // Cards that outlived their runs end too, so a tool that waits on one hears about it.
    const cards = this.hub.commit((emit) => this.broker.cancelBot(emit, botId));
    for (const card of cards) card.settle({ status: "cancelled" });
    this.supervisor.cancelIdle(botId);
    this.restState.delete(botId);
    this.memoryHeld.delete(botId);
  }

  /**
   * A run that is stopping waits on nothing any more: the cards it waits on are cancelled at
   * once, so a late answer cannot reach an engine that was told to stop. The run keeps its
   * waiting status until the turn has ended.
   */
  private cancelHeldCards(active: ActiveRun): void {
    if (active.engineCards.size === 0 && active.heldTools.size === 0) return;
    const now = this.clock.now();
    const settled: OpenCard[] = [];
    this.hub.commit((emit) => {
      for (const id of [
        ...[...active.engineCards.values()].map((c) => c.id),
        ...active.heldTools.keys(),
      ]) {
        const card = this.broker.close(emit, id, "cancelled");
        if (card) settled.push(card);
      }
      active.engineCards.clear();
      active.heldTools.clear();
      this.refreshBot(active.botId, emit, now);
    });
    for (const card of settled) card.settle({ status: "cancelled" });
  }

  /**
   * A helper's mode: its bot's mode when it may change files, Read only otherwise, never looser
   * than the bot. Full auto also needs the `fullAutoAllowed` flag.
   */
  private childMode(
    bot: Bot,
    spec: Pick<ChildSpec, "role" | "mayChangeFiles">,
  ): PermissionMode | { refused: string } {
    const mode = helperMode(bot.permissionMode, spec.role, spec.mayChangeFiles);
    if (mode === "full_auto" && !(this.deps.flags ?? NO_FLAGS).fullAutoAllowed()) {
      return {
        refused:
          "A helper cannot change files in Full auto while Full auto is switched off in Settings.",
      };
    }
    return mode;
  }

  private stopChildren(runId: string): void {
    for (const child of this.store.runs.listChildren(runId)) {
      if (child.status === "queued" || ACTIVE_STATUSES.includes(child.status)) {
        this.stopRun(child.id, PARENT_STOP);
      }
    }
  }

  // ---- cards ----

  async respondApproval(
    id: string,
    decision: ApprovalDecision,
    message?: string,
    scope?: AllowScope,
  ): Promise<Approval> {
    const record = this.store.approvals.get(id);
    if (!record) throw notFound("That card");
    if (record.status !== "pending")
      throw new CoreError("conflict", "This card was already answered.");
    const card = this.broker.get(id);
    const active = this.active.get(record.runId);
    if (card?.source === "engine" && active && this.engineWaitsOn(active, card)) {
      if (active.session?.dead) throw this.engineGone(active);
    } else if (!card || card.source === "engine") {
      this.closeOrphan(id);
      throw new CoreError("conflict", "The run that asked for this has ended.");
    }
    const now = this.clock.now();
    const result = this.hub.commit((emit) => {
      const decided = this.broker.decide(emit, id, decision, {
        ...(scope === undefined ? {} : { scope }),
        ...(message === undefined ? {} : { message }),
      });
      if (active) this.forgetCard(active, card);
      if (active) this.syncRunStatus(active, emit);
      this.refreshBot(record.botId, emit, now);
      return decided;
    });
    if (card.source === "engine" && active?.session) {
      const engineDecision =
        decision === "allow_once" ? "allow" : decision === "allow_always" ? "allow_always" : "deny";
      try {
        await active.session.engine.respondApproval(record.requestId, engineDecision, message);
      } catch (error) {
        throw this.answerFailed(active, "approval", error);
      }
    } else {
      card.settle(result.outcome);
    }
    return toApproval(result.record);
  }

  /** Answers a question. The first answer wins, from the user or the bot (master plan 4.20). */
  async answerQuestion(
    id: string,
    answers: QuestionAnswers,
    by: Answerer = "user",
  ): Promise<Question> {
    const record = this.store.questions.get(id);
    if (!record) throw notFound("That question");
    if (record.status !== "pending" && record.status !== "with_bot") {
      throw new CoreError("conflict", "This question was already answered.");
    }
    const known = new Set(record.questions.map((q) => q.id));
    const unknown = Object.keys(answers).find((key) => !known.has(key));
    if (unknown !== undefined)
      throw new CoreError("invalid", `There is no question "${unknown}" on this card.`);
    const card = this.broker.get(id);
    const active = this.active.get(record.runId);
    if (card?.source === "engine" && active && this.engineWaitsOn(active, card)) {
      if (active.session?.dead) throw this.engineGone(active);
    } else if (!card || card.source === "engine") {
      this.closeOrphan(id);
      throw new CoreError("conflict", "The run that asked this has ended.");
    }
    const now = this.clock.now();
    const result = this.hub.commit((emit) => {
      const answered = this.broker.answer(emit, id, answers, by);
      if (active) this.forgetCard(active, card);
      if (active) this.syncRunStatus(active, emit);
      this.refreshBot(record.botId, emit, now);
      return answered;
    });
    if (card.source === "engine" && active?.session) {
      try {
        await active.session.engine.answerQuestion(record.requestId, answers);
      } catch (error) {
        throw this.answerFailed(active, "question", error);
      }
    } else {
      card.settle(result.outcome);
    }
    return toQuestion(result.record);
  }

  /** A question its bot had first goes to the user: it becomes `pending`. */
  releaseQuestion(id: string): Question {
    const record = this.store.questions.get(id);
    if (!record) throw notFound("That question");
    const now = this.clock.now();
    const updated = this.hub.commit((emit) => {
      const released = this.broker.release(emit, id);
      this.refreshBot(record.botId, emit, now);
      return released;
    });
    return toQuestion(updated);
  }

  /**
   * An approval card raised by one of KivoBot's tools (master plan 4.7). The run waits on it
   * until it is decided, or until the tool calls `markActive` or `releaseCard`; after that the
   * card stays open on its own. A rule that matches decides at once, and no card is shown.
   */
  openToolApproval(
    runId: string,
    spec: {
      toolKind: ToolKind;
      title: string;
      detail: string;
      warning?: string | null;
      canAlwaysAllow?: boolean;
      /**
       * Always show the card: permission rules are not checked, and the card offers no
       * Always allow, since a saved rule would never apply. For tools whose policy is
       * "always a card", such as creating a bot or a routine (master plan 4.6).
       */
      skipRules?: boolean;
      /** `save` for a tool that saves something new: the card reads Save. Else `kivobot`. */
      origin?: "kivobot" | "save";
    },
  ): { approval: Approval | null; outcome: Promise<CardOutcome> } {
    const active = this.requireActive(runId);
    const ruled = spec.skipRules
      ? null
      : this.broker.match(active.botId, spec.toolKind, spec.detail);
    if (ruled) {
      this.auditRule(active, spec.toolKind, ruled);
      const outcome: CardOutcome =
        ruled === "allow"
          ? { status: "allowed", decision: "allow_once" }
          : { status: "denied", message: "A rule for this bot refuses this." };
      return { approval: null, outcome: Promise.resolve(outcome) };
    }
    const now = this.clock.now();
    let settle: (outcome: CardOutcome) => void = () => {};
    const outcome = new Promise<CardOutcome>((resolve) => {
      settle = resolve;
    });
    const record = this.hub.commit((emit) => {
      const opened = this.broker.openApproval(emit, {
        ...this.cardBase(active, now, "tool", null),
        origin: spec.origin ?? "kivobot",
        toolKind: spec.toolKind,
        title: spec.title,
        detail: spec.detail,
        warning: spec.warning ?? null,
        canAlwaysAllow: spec.skipRules ? false : (spec.canAlwaysAllow ?? false),
        callId: null,
        settle,
      });
      active.heldTools.set(opened.id, "approval");
      this.syncRunStatus(active, emit);
      this.refreshBot(active.botId, emit, now);
      return opened;
    });
    this.pump();
    return { approval: toApproval(record), outcome };
  }

  /** A question card raised by one of KivoBot's tools (`ask_user`). The same waiting rule applies. */
  openToolQuestion(
    runId: string,
    questions: QuestionPrompt[],
  ): { question: Question; outcome: Promise<CardOutcome> } {
    const active = this.requireActive(runId);
    const now = this.clock.now();
    let settle: (outcome: CardOutcome) => void = () => {};
    const outcome = new Promise<CardOutcome>((resolve) => {
      settle = resolve;
    });
    const record = this.hub.commit((emit) => {
      const opened = this.broker.openQuestion(emit, {
        ...this.cardBase(active, now, "tool", null),
        questions,

        settle,
      });
      active.heldTools.set(opened.id, "question");
      this.syncRunStatus(active, emit);
      this.refreshBot(active.botId, emit, now);
      return opened;
    });
    this.pump();
    return { question: toQuestion(record), outcome };
  }

  private requireActive(runId: string): ActiveRun {
    const active = this.active.get(runId);
    if (!active || active.ended || active.stop)
      throw new CoreError("conflict", "That run is not active.");
    return active;
  }

  private cardBase(
    active: ActiveRun,
    now: number,
    source: "engine" | "tool",
    requestId: string | null,
  ) {
    return {
      botId: active.botId,
      runId: active.runId,
      sessionId: active.session?.sessionId ?? null,
      fromHelper: active.isChild,
      helperLabel: active.isChild ? this.helperLabel(active) : null,
      groupId: active.groupId,
      source,
      requestId,
      held: true,
      expiresAt: this.cardExpiry(active, now),
      itemAt: this.itemTime(active.botId),
    };
  }

  /** When a card of this run expires: routine and peer work waits `backgroundCardMinutes`. */
  private cardExpiry(active: ActiveRun, now: number): number | null {
    if (!BACKGROUND_TRIGGERS.includes(active.rootTrigger)) return null;
    const minutes = this.deps.settings().backgroundCardMinutes;
    return minutes > 0 ? now + minutes * 60_000 : null;
  }

  /**
   * Puts the model the engine named on the run, in place of what was asked for, which can be
   * an alias such as `default` (master plan 4.20: every helper shows its real model). A
   * helper's record and label take it too, so its card, chat row, and result name it.
   */
  private showReportedModel(active: ActiveRun, model: string): void {
    const current = this.store.runs.get(active.runId);
    if (!current || active.ended) return;
    const helperModel = current.helper?.model ?? null;
    if (current.model === model && (current.helper === null || helperModel === model)) return;
    if (active.isChild) active.label = model;
    const now = this.clock.now();
    this.hub.commit((emit) => {
      const run: RunRecord = {
        ...current,
        model,
        helper: current.helper ? { ...current.helper, model } : null,
      };
      this.store.runs.update(run);
      emit({ type: "run.updated", run: toRun(run) });
      this.refreshBot(active.botId, emit, now);
    });
  }

  private helperLabel(active: ActiveRun): string {
    const record = this.store.runs.get(active.runId);
    const connection = record?.helper
      ? this.store.connections.get(record.helper.connectionId)
      : null;
    const provider = connection ? (connection.displayName ?? connection.label) : "Helper";
    const model = record?.helper?.model ?? null;
    return model && !isModelAlias(model) ? `${provider} · ${model}` : provider;
  }

  /**
   * The engine exited while the card was open: the answer is not stored or sent, and the run
   * ends now as engine_exited, the same way the exit itself would end it a moment later.
   */
  private engineGone(active: ActiveRun): CoreError {
    const outcome: Outcome = {
      status: "failed",
      error: { code: "engine_exited", message: "The engine stopped unexpectedly." },
    };
    if (active.forceEnd) {
      active.forcedOutcome = outcome;
      active.forceEnd();
    } else {
      this.finish(active, outcome);
    }
    return new CoreError(
      "engine_unavailable",
      "The engine stopped before your answer reached it, so the run ended.",
    );
  }

  private engineWaitsOn(active: ActiveRun | undefined, card: OpenCard): boolean {
    return (
      active !== undefined &&
      active.session !== null &&
      card.requestId !== null &&
      active.engineCards.has(card.requestId)
    );
  }

  private forgetCard(active: ActiveRun, card: OpenCard): void {
    if (card.requestId !== null) active.engineCards.delete(card.requestId);
    active.heldTools.delete(card.id);
  }

  private onCardExpired(card: OpenCard): void {
    const active = this.active.get(card.runId);
    const held = card.held;
    const now = this.clock.now();
    this.hub.commit((emit) => {
      this.broker.close(emit, card.id, "expired");
      if (active) this.forgetCard(active, card);
      this.refreshBot(card.botId, emit, now);
    });
    card.settle({ status: "expired" });
    if (active && held && !active.ended) {
      this.stopRun(active.runId, {
        outcome: { status: "expired" },
        note: active.isChild
          ? null
          : {
              kind: "card_expired",
              text: "This needed you, and the card timed out. Run it again when you are ready.",
            },
      });
    }
  }

  /** A card whose run is gone, which can only happen after a crash: mark it cancelled. */
  private closeOrphan(id: string): void {
    const card = this.hub.commit((emit) => this.broker.close(emit, id, "cancelled"));
    card?.settle({ status: "cancelled" });
  }

  /**
   * The engine did not take the user's answer, so it would wait for ever while KivoBot shows
   * the run as running. The run fails with the reason, the engine session is closed (the next
   * run resumes it), and the request fails with an error the user can read.
   */
  private answerFailed(
    active: ActiveRun,
    card: "approval" | "question",
    error: unknown,
  ): CoreError {
    const reason = messageOf(error);
    this.deps.log.warn(`${card}.engine_answer_failed`, { runId: active.runId, message: reason });
    this.failNow(active, {
      status: "failed",
      error: { code: "engine_error", message: `The engine did not take your answer: ${reason}` },
    });
    return new CoreError(
      "engine_unavailable",
      `The engine did not take your answer, so the run stopped. ${reason}`,
    );
  }

  private failNow(active: ActiveRun, outcome: Outcome): void {
    // Close the session first: its sync part takes it out of use, so a queued run that
    // starts in `finish` opens a fresh one.
    if (active.session) void this.disposeSession(active.session);
    active.forcedOutcome = outcome;
    active.forceEnd?.();
    this.finish(active, outcome);
  }

  // ---- rules ----

  listRules(botId: string) {
    return this.broker.listRules(botId);
  }

  deleteRule(id: string): void {
    this.broker.deleteRule(id);
  }

  private auditRule(active: ActiveRun, toolKind: ToolKind, effect: "allow" | "deny"): void {
    this.store.auditLog.append({
      at: iso(this.clock.now()),
      action: "approval.ruled",
      botId: active.botId,
      detail: { runId: active.runId, toolKind, effect },
    });
  }

  // ---- sessions ----

  /**
   * Ends the bot's engine session. With a reason, the session record ends too, so the next
   * run starts a new session (reset, a new connection). Without one, the next run resumes.
   */
  async closeSession(botId: string, endReason: string | null): Promise<void> {
    const live = this.sessions.get(botId);
    this.supervisor.cancelIdle(botId);
    if (live) await this.disposeSession(live);
    if (endReason !== null) {
      const record = this.store.sessions.current(botId, "bot");
      if (record) this.store.sessions.end(record.id, iso(this.clock.now()), endReason);
    }
  }

  /**
   * One turn on a new engine session that is not a run (T33, the summary before a switch).
   * The session is Read only and lists none of KivoBot's tools. A card the engine raises is
   * denied at once and a question ends the turn. Returns the turn's text. Throws when the
   * provider cannot be used, the turn fails, or it takes longer than `timeoutMs`.
   */
  async oneShot(input: {
    botId: string;
    connectionId: string;
    model: string | null;
    effort: string | null;
    instructions: string;
    text: string;
    timeoutMs: number;
  }): Promise<string> {
    const bot = this.store.bots.get(input.botId);
    if (!bot) throw notFound("That bot");
    const connection = this.store.connections.get(input.connectionId);
    if (!connection) throw notFound("That provider");
    const problem = connectionProblem(connection);
    if (problem) throw new CoreError("engine_unavailable", problem);
    const adapter = this.deps.adapters.adapterFor(connection);
    if (!adapter)
      throw new CoreError(
        "engine_unavailable",
        `${connection.label} is not available in this build.`,
      );
    const started = this.clock.now();
    const record = {
      id: newId(started),
      botId: bot.id,
      connectionId: connection.id,
      workspacePath: bot.workspacePath,
      engineSessionId: null,
      scope: "helper" as const,
      parentRunId: null,
      startedAt: iso(started),
      endedAt: null,
      endReason: null,
    };
    this.store.sessions.insert(record);
    let timer: TimerId | null = null;
    // The time limit covers starting the engine as well as its answer.
    const opening = this.open(adapter, {
      key: `once:${record.id}`,
      bot,
      connection,
      sessionId: record.id,
      resumeId: null,
      model: input.model,
      effort: input.effort,
      mode: "read_only",
      instructions: input.instructions,
      scope: "helper",
    });
    const turn = (async () => {
      const opened = await opening;
      const done: string[] = [];
      let partial = "";
      for await (const event of opened.engine.runTurn({ context: "", text: input.text })) {
        if (event.type === "text_delta") partial += event.text;
        else if (event.type === "text_done") {
          done.push(event.text);
          partial = "";
        } else if (event.type === "approval_request") {
          void opened.engine
            .respondApproval(event.requestId, "deny", "Only write the summary.")
            .catch(() => {});
        } else if (event.type === "question_request") {
          void opened.engine.interrupt().catch(() => {});
        } else if (event.type === "turn_end") {
          if (event.status !== "completed") {
            throw new CoreError(
              "engine_unavailable",
              event.error?.message ?? "The engine did not finish the turn.",
            );
          }
          break;
        }
      }
      return [...done, partial].join("\n").trim();
    })();
    const late = new Promise<never>((_, reject) => {
      timer = this.clock.setTimeout(
        () => reject(new CoreError("engine_unavailable", "The engine took too long to answer.")),
        input.timeoutMs,
      );
    });
    try {
      return await Promise.race([turn, late]);
    } finally {
      if (timer !== null) this.clock.clearTimeout(timer);
      turn.catch(() => {});
      // A session that opens after the time is up is closed as soon as it opens. Closing does
      // not hold up the answer by more than a few seconds.
      const closing = opening.then(
        (opened) => this.disposeSession(opened),
        () => {},
      );
      await Promise.race([
        closing,
        new Promise<void>((resolve) => {
          const id = this.clock.setTimeout(resolve, ONE_SHOT_CLOSE_MS);
          void closing.then(() => this.clock.clearTimeout(id));
        }),
      ]);
      this.store.sessions.end(record.id, iso(this.clock.now()), "one_shot");
    }
  }

  private async disposeSession(live: LiveSession): Promise<void> {
    if (this.sessions.get(live.key) === live) this.sessions.delete(live.key);
    if (live.dead) return;
    live.dead = true;
    this.deps.support.revokeToken(live.token);
    this.supervisor.untrack(live.sessionId);
    try {
      await live.engine.dispose();
    } catch (error) {
      this.deps.log.warn("session.dispose_failed", {
        botId: live.botId,
        message: messageOf(error),
      });
    }
  }

  // ---- reconnects ----

  /**
   * Saves the text so far of every streaming item and sends it as `item.updated`. A client
   * that just (re)subscribed then holds the exact text, and the live deltas continue from it.
   */
  flushStreaming(botId?: string): void {
    const now = this.clock.now();
    for (const active of this.active.values()) {
      if (botId !== undefined && active.botId !== botId) continue;
      const streams = this.streamsOf(active);
      if (streams.length === 0) continue;
      this.hub.commit((emit) => {
        for (const stream of streams) {
          stream.item = { ...stream.item, updatedAt: iso(now) };
          stream.dirty = false;
          this.store.items.update(stream.item);
          emit({ type: "item.updated", item: stream.item });
        }
      });
    }
  }

  /** The live state of every bot that has work in progress, for a client that just subscribed. */
  liveStates(): Array<{ botId: string; state: BotStatus["state"]; activity: string | null }> {
    const botIds = new Set<string>();
    for (const active of this.active.values()) botIds.add(active.botId);
    const out = [];
    for (const botId of botIds) {
      const bot = this.store.bots.get(botId);
      if (bot) out.push({ botId: bot.id, state: bot.status.state, activity: bot.status.activity });
    }
    return out;
  }

  // ---- startup and shutdown ----

  /**
   * After a restart: runs that were active become `interrupted` with a note and are never
   * run again. Open cards are cancelled. Streaming items stop streaming. Engine processes a
   * previous daemon left behind are killed after the start-time check. A queued helper run
   * is cancelled, because its session settings lived in memory. Then queued runs start.
   */
  recover(): { interrupted: number; leftovers: number } {
    const now = this.clock.now();
    const runs = this.store.runs.listByStatus(ACTIVE_STATUSES);
    const orphans = this.store.runs.listByStatus(["queued"]).filter((r) => r.parentRunId !== null);
    this.hub.commit((emit) => {
      for (const record of runs) {
        const run: RunRecord = { ...record, status: "interrupted", endedAt: iso(now) };
        this.store.runs.update(run);
        emit({ type: "run.updated", run: toRun(run) });
        for (const item of this.store.items.listForRun(record.id)) {
          if (item.kind === "tool_call" && item.status === "running") {
            const ended: Item = { ...item, status: "failed", updatedAt: iso(now) };
            this.store.items.update(ended);
            emit({ type: "item.updated", item: ended });
          }
        }
        const note = this.newNote(
          "run_interrupted",
          "KivoBot stopped while this was running. It was not run again.",
          {
            botId: record.botId,
            runId: record.id,
            sessionId: record.sessionId,
            fromHelper: record.parentRunId !== null,
            groupId: this.rootGroup(record),
          },
        );
        this.store.items.insert(note);
        emit({ type: "item.added", item: note });
      }
      for (const record of orphans) {
        const run: RunRecord = { ...record, status: "cancelled", endedAt: iso(now) };
        this.store.runs.update(run);
        emit({ type: "run.updated", run: toRun(run) });
      }
      this.broker.cancelStored(emit);
      for (const item of this.store.items.listStreaming()) {
        if (item.kind !== "bot_message" && item.kind !== "reasoning") continue;
        const ended = { ...item, streaming: false, updatedAt: iso(now) };
        this.store.items.update(ended);
        emit({ type: "item.updated", item: ended });
      }
      for (const bot of this.store.bots.list()) {
        const busy =
          bot.status.state !== "idle" &&
          bot.status.state !== "done" &&
          bot.status.state !== "error";
        if (busy || bot.status.needsYou || bot.status.activity !== null) {
          this.setBot(bot.id, { state: "idle", activity: null, needsYou: false }, emit, now);
        }
      }
    });
    const leftovers = this.supervisor.killLeftovers();
    if (runs.length > 0) this.deps.log.info("runs.recovered", { interrupted: runs.length });
    this.pump();
    return { interrupted: runs.length, leftovers };
  }

  /**
   * Stops engine sessions without touching run state. The next start marks the runs that
   * were active as interrupted, the same way it does after a crash.
   */
  async shutdown(): Promise<void> {
    this.closed = true;
    for (const active of this.active.values()) {
      if (active.persistTimer !== null) this.clock.clearTimeout(active.persistTimer);
      if (active.graceTimer !== null) this.clock.clearTimeout(active.graceTimer);
      if (active.progress?.timer != null) this.clock.clearTimeout(active.progress.timer);
      active.watch.stop();
      this.persist(active);
    }
    if (this.pressureTimer !== null) this.clock.clearTimeout(this.pressureTimer);
    this.broker.shutdown();
    this.supervisor.shutdown();
    await Promise.all([...this.sessions.values()].map((live) => this.disposeSession(live)));
  }

  // ---- one run ----

  /** Starts a queued run. Returns false when it could not start. */
  private start(record: RunRecord): boolean {
    const bot = this.store.bots.get(record.botId);
    if (!bot) return false;
    const isChild = record.parentRunId !== null;
    const spec = isChild ? (this.childSessions.get(record.id) ?? null) : null;
    if (isChild && !spec) {
      this.deps.log.warn("run.child_without_session", { runId: record.id });
      this.stopRun(record.id, PARENT_STOP);
      return false;
    }
    if (spec) {
      // The bot's mode may have changed since the run was queued: take the stricter one.
      const decided = this.childMode(bot, spec);
      if (typeof decided === "string") spec.mode = stricterMode(spec.mode, decided);
      else spec.refused = decided.refused;
    }
    const connection = spec ? this.store.connections.get(spec.connectionId) : null;
    const settings = this.deps.settings();
    const rootTrigger = this.rootTrigger(record);
    const minutes =
      rootTrigger === "routine" ? settings.routineTimeoutMinutes : settings.runTimeoutMinutes;
    const watch = new RunWatch({
      clock: this.clock,
      silenceMs: this.deps.silenceMs ?? SILENCE_MS,
      timeoutMs: minutes * 60_000,
      onBlocked: () => this.refreshBot(bot.id, null, this.clock.now()),
      onTimeout: () => {
        const current = this.active.get(record.id);
        if (current) this.onTimeout(current, minutes);
      },
    });
    const active: ActiveRun = {
      runId: record.id,
      botId: bot.id,
      groupId: this.rootGroup(record),
      parentRunId: record.parentRunId,
      isChild,
      rootTrigger,
      status: "starting",
      session: null,
      text: null,
      reasoning: null,
      tools: new Map(),
      planItemId: null,
      engineCards: new Map(),
      heldTools: new Map(),
      waitingCount: 0,
      stop: null,
      forceEnd: null,
      forcedOutcome: null,
      persistTimer: null,
      graceTimer: null,
      rateLimited: false,
      usage: null,
      ended: false,
      state: "thinking",
      activity: null,
      progress: null,
      watch,
      riskyTool: false,
      startAbort: null,
      attempt: record.attempt,
      label: childLabel(spec?.model ?? null, connection),
      title: record.helper?.title ?? "",
    };
    this.active.set(record.id, active);
    if (!isChild) {
      this.activeByBot.set(bot.id, active);
      this.supervisor.cancelIdle(bot.id);
    }

    const now = this.clock.now();
    this.hub.commit((emit) => {
      const run: RunRecord = {
        ...record,
        status: "starting",
        startedAt: iso(now),
        model: spec ? spec.model : bot.model,
        effort: spec ? spec.effort : bot.effort,
        permissionMode: spec ? spec.mode : bot.permissionMode,
        connectionId: spec ? spec.connectionId : bot.connectionId,
      };
      this.checkTransition(record.status, "starting", record.id);
      this.store.runs.update(run);
      emit({ type: "run.updated", run: toRun(run) });
      this.unqueueItem(record, emit, now, true);
      this.refreshBot(bot.id, emit, now, true);
    });
    this.supervisor.syncKeepAwake(this.active.size);

    this.execute(active).catch((error) => {
      this.deps.log.error("run.crashed", { runId: record.id, message: messageOf(error) });
      this.finish(active, {
        status: "failed",
        error: { code: "internal", message: messageOf(error) },
      });
    });
    return true;
  }

  /** The group chat of the run at the top of the chain (M2, T41). */
  private rootGroup(record: RunRecord): string | null {
    let current: RunRecord | null = record;
    for (let depth = 0; depth < 8 && current?.parentRunId; depth++) {
      current = this.store.runs.get(current.parentRunId);
    }
    return current?.groupId ?? null;
  }

  private rootTrigger(record: RunRecord): RunTrigger {
    let current: RunRecord | null = record;
    for (let depth = 0; depth < 8 && current?.parentRunId; depth++) {
      current = this.store.runs.get(current.parentRunId);
    }
    return current?.trigger ?? record.trigger;
  }

  private onTimeout(active: ActiveRun, minutes: number): void {
    if (active.ended || active.stop) return;
    this.deps.log.warn("run.timeout", { runId: active.runId, minutes });
    this.stopRun(active.runId, {
      outcome: {
        status: "failed",
        error: {
          code: "timeout",
          message: `This ran for more than ${minutes} minutes, so it was stopped.`,
        },
      },
      note: null,
    });
  }

  private async execute(active: ActiveRun): Promise<void> {
    const record = this.store.runs.get(active.runId);
    const bot = this.store.bots.get(active.botId);
    if (!record || !bot) return this.finish(active, { status: "cancelled" });
    const spec = active.isChild ? (this.childSessions.get(active.runId) ?? null) : null;
    if (spec?.refused) {
      return this.finish(active, {
        status: "failed",
        error: { code: "mode_refused", message: spec.refused },
      });
    }
    const connection = this.store.connections.get(spec ? spec.connectionId : bot.connectionId);
    const unusable = connectionProblem(connection);
    if (unusable) {
      return this.finish(active, {
        status: "failed",
        error: { code: "engine_unavailable", message: unusable },
      });
    }
    if (!active.isChild && this.startHooks.length > 0) {
      await this.runStartHooks(active, record, bot);
      if (active.ended) return;
      if (active.stop) return this.finish(active, active.stop.outcome);
    }

    for (;;) {
      let session: LiveSession;
      try {
        session = spec
          ? await this.openChildSession(active, bot, connection as Connection, spec)
          : await this.ensureSession(bot, connection as Connection);
      } catch (error) {
        return this.finish(active, {
          status: "failed",
          error: { code: "engine_unavailable", message: messageOf(error) },
        });
      }
      if (active.ended) {
        if (session.child) void this.disposeSession(session);
        return;
      }
      active.session = session;
      if (active.stop) return this.finish(active, active.stop.outcome);

      this.hub.commit((emit) => {
        const current = this.store.runs.get(active.runId);
        if (!current) return;
        const run: RunRecord = {
          ...current,
          sessionId: session.sessionId,
          attempt: active.attempt,
        };
        if (active.status === "starting") {
          this.checkTransition("starting", "running", active.runId);
          run.status = "running";
          active.status = "running";
        }
        this.store.runs.update(run);
        emit({ type: "run.updated", run: toRun(run) });
        this.syncRunStatus(active, emit);
      });
      this.schedulePersist(active);
      // A later run on a session whose engine already named its model.
      if (session.reportedModel) this.showReportedModel(active, session.reportedModel);

      const outcome = await this.runTurn(active, session, record, bot);
      if (active.ended) return;
      if (this.retryAllowed(active, outcome)) {
        this.prepareRetry(active, session, outcome);
        continue;
      }
      return this.finish(active, outcome);
    }
  }

  /** Waits for the start hooks, at most `START_HOOK_MS`, and no longer once the run is stopped. */
  private async runStartHooks(active: ActiveRun, record: RunRecord, bot: Bot): Promise<void> {
    const abort = new AbortController();
    active.startAbort = abort;
    let timer: TimerId | null = null;
    const ended = new Promise<void>((resolve) => {
      timer = this.clock.setTimeout(() => {
        this.deps.log.warn("run.start_hook_slow", { runId: active.runId });
        abort.abort("timeout");
      }, START_HOOK_MS);
      abort.signal.addEventListener("abort", () => resolve(), { once: true });
    });
    const hooks = Promise.all(
      [...this.startHooks].map(async (hook) => {
        try {
          await hook(record, bot, abort.signal);
        } catch (error) {
          this.deps.log.warn("run.start_hook_failed", {
            runId: active.runId,
            message: messageOf(error),
          });
        }
      }),
    );
    await Promise.race([hooks, ended]);
    if (timer !== null) this.clock.clearTimeout(timer);
    active.startAbort = null;
  }

  private async runTurn(
    active: ActiveRun,
    session: LiveSession,
    record: RunRecord,
    bot: Bot,
  ): Promise<Outcome> {
    const now = this.clock.now();
    const extras = this.collectExtras(record, bot, now);
    const context = (this.deps.turnContext ?? this.defaultTurnContext)(record, bot, now, extras);
    let outcome: Outcome | null = null;
    active.forcedOutcome = null;
    try {
      const attachments = this.turnAttachments(record);
      const iterator = session.engine
        .runTurn({ context, text: record.request, ...(attachments ? { attachments } : {}) })
        [Symbol.asyncIterator]();
      const forced = new Promise<"forced">((resolve) => {
        active.forceEnd = () => resolve("forced");
      });
      for (;;) {
        const next = await Promise.race([iterator.next(), forced]);
        if (next === "forced") {
          outcome = active.forcedOutcome ?? { status: "cancelled" };
          break;
        }
        if (next.done) break;
        if (active.ended) return { status: "cancelled" };
        active.watch.event();
        outcome = this.handle(active, next.value);
        if (outcome) break;
      }
      void iterator.return?.();
    } catch (error) {
      outcome = { status: "failed", error: { code: "engine_error", message: messageOf(error) } };
    }
    active.forceEnd = null;
    return (
      outcome ??
      (active.stop
        ? active.stop.outcome
        : {
            status: "failed",
            error: {
              code: "engine_error",
              message: "The engine stopped without finishing the reply.",
            },
          })
    );
  }

  /** The attachments of the user's message that started this run, with their full paths (T37). */
  private turnAttachments(record: RunRecord): TurnAttachment[] | null {
    if (record.trigger !== "user" || !record.triggerRef) return null;
    const item = this.store.items.get(record.triggerRef);
    if (item?.kind !== "user_message" || !item.attachments?.length) return null;
    const pathOf = this.deps.attachmentPath;
    if (!pathOf) {
      this.deps.log.warn("run.attachments_dropped", { runId: record.id });
      return null;
    }
    return item.attachments.map((a) => ({
      id: a.id,
      name: a.name,
      kind: a.kind,
      mime: a.mime,
      bytes: a.bytes,
      path: pathOf(a),
    }));
  }

  /** A run whose engine died is retried once when no risky tool had started (master plan 4.5). */
  private retryAllowed(active: ActiveRun, outcome: Outcome): boolean {
    return (
      outcome.status === "failed" &&
      CRASH_CODES.includes(outcome.error?.code ?? "") &&
      active.attempt === 0 &&
      !active.riskyTool &&
      !active.stop &&
      !this.closed
    );
  }

  private prepareRetry(active: ActiveRun, session: LiveSession, outcome: Outcome): void {
    this.deps.log.warn("run.retry_after_crash", {
      runId: active.runId,
      code: outcome.error?.code ?? null,
    });
    active.attempt = 1;
    active.riskyTool = false;
    active.watch.pause();
    if (active.persistTimer !== null) this.clock.clearTimeout(active.persistTimer);
    active.persistTimer = null;
    void this.disposeSession(session);
    active.session = null;
    const now = this.clock.now();
    const settled: Array<[OpenCard, CardOutcome]> = [];
    this.hub.commit((emit) => {
      this.endStream(active, "reasoning", now);
      this.endStream(active, "text", now);
      this.failOpenTools(active, emit, now);
      for (const { id } of active.engineCards.values()) {
        const card = this.broker.close(emit, id, "cancelled");
        if (card) settled.push([card, { status: "cancelled" }]);
      }
      active.engineCards.clear();
      active.state = "thinking";
      active.activity = null;
      this.syncRunStatus(active, emit);
      this.refreshBot(active.botId, emit, now);
    });
    for (const [card, result] of settled) card.settle(result);
  }

  private collectExtras(record: RunRecord, bot: Bot, now: number): TurnExtras {
    const extras: TurnExtras = { lines: [], memoryChanges: [] };
    for (const provider of this.providers) {
      try {
        const out = provider(record, bot, now);
        if (out?.lines) extras.lines.push(...out.lines);
        if (out?.memoryChanges) extras.memoryChanges.push(...out.memoryChanges);
      } catch (error) {
        this.deps.log.warn("runs.context_provider_failed", { message: messageOf(error) });
      }
    }
    return extras;
  }

  private readonly defaultTurnContext = (
    run: RunRecord,
    _bot: Bot,
    now: number,
    extras: TurnExtras,
  ): string =>
    buildTurnContext(
      { kind: run.trigger },
      now,
      extras.memoryChanges,
      extras.lines,
      this.deps.settings().timeZone,
    );

  private readonly defaultInstructions = (bot: Bot): string => {
    const team = this.store.bots
      .list()
      .filter((b) => b.id !== bot.id && !b.hidden)
      .map((b) => ({ name: b.name, job: b.job }));
    const memory = (this.deps.memory ?? EMPTY_MEMORY).read(bot);
    return buildInstructions(bot, { name: this.deps.settings().userName }, team, memory);
  };

  /** A bot's standing instructions: the default or injected ones, then the added sections. */
  private instructionsFor(bot: Bot): string {
    const base = (this.deps.instructions ?? this.defaultInstructions)(bot);
    const extra: string[] = [];
    for (const section of this.sections) {
      try {
        const lines = section(bot);
        if (lines && lines.length > 0) extra.push("", ...lines);
      } catch (error) {
        this.deps.log.warn("runs.instruction_section_failed", { message: messageOf(error) });
      }
    }
    return extra.length > 0 ? `${base}\n${extra.join("\n")}` : base;
  }

  /** Turns one engine event into items and events. Returns the outcome at `turn_end`. */
  private handle(active: ActiveRun, event: EngineEvent): Outcome | null {
    const now = this.clock.now();
    const owner = this.owner(active);
    switch (event.type) {
      case "session":
        if (active.session) {
          this.store.sessions.setEngineSessionId(active.session.sessionId, event.engineSessionId);
          if (event.model) {
            active.session.reportedModel = event.model;
            this.showReportedModel(active, event.model);
          }
        }
        return null;
      case "text_delta":
        this.appendStream(active, "text", event.text);
        return null;
      case "text_done":
        this.endStream(active, "text", now, event.text);
        return null;
      case "reasoning_delta":
        this.appendStream(active, "reasoning", event.text);
        return null;
      case "reasoning_done":
        this.endStream(active, "reasoning", now, event.text);
        return null;
      case "tool_start": {
        this.endStream(active, "text", now);
        this.endStream(active, "reasoning", now);
        if (forbidsRetry(event.toolKind)) active.riskyTool = true;
        const item = this.newItem("tool_call", owner, {
          toolKind: event.toolKind,
          title: event.title,
          input: event.input,
          status: "running",
          output: null,
          diff: null,
        });
        active.tools.set(event.callId, { item, dirty: false });
        active.state = "working";
        active.activity = event.title;
        this.hub.commit((emit) => {
          this.store.items.insert(item);
          emit({ type: "item.added", item });
          this.refreshBot(active.botId, null, now);
        });
        return null;
      }
      case "tool_output": {
        const tool = active.tools.get(event.callId);
        if (!tool) return null;
        tool.item = { ...tool.item, output: (tool.item.output ?? "") + event.append };
        tool.dirty = true;
        this.hub.live({ type: "tool.output", itemId: tool.item.id, append: event.append });
        return null;
      }
      case "tool_end": {
        const tool = active.tools.get(event.callId);
        if (!tool) return null;
        active.tools.delete(event.callId);
        const item: ToolCallItem = {
          ...tool.item,
          status: event.status,
          output: event.output ?? tool.item.output,
          diff: event.diff ?? null,
          updatedAt: iso(now),
        };
        const working = active.tools.size > 0;
        active.state = working ? "working" : "thinking";
        active.activity = working ? active.activity : null;
        this.hub.commit((emit) => {
          this.store.items.update(item);
          emit({ type: "item.updated", item });
          this.refreshBot(active.botId, null, now);
        });
        return null;
      }
      case "plan": {
        this.hub.commit((emit) => {
          const existing = active.planItemId ? this.store.items.get(active.planItemId) : null;
          if (existing?.kind === "plan") {
            const item: Item = { ...existing, steps: event.steps, updatedAt: iso(now) };
            this.store.items.update(item);
            emit({ type: "item.updated", item });
          } else {
            const item = this.newItem("plan", owner, { steps: event.steps });
            active.planItemId = item.id;
            this.store.items.insert(item);
            emit({ type: "item.added", item });
          }
        });
        return null;
      }
      case "approval_request":
        this.onEngineApproval(active, event, now);
        return null;
      case "question_request":
        this.onEngineQuestion(active, event, now);
        return null;
      case "usage": {
        const usage: RunUsage = { ...(active.usage ?? {}) };
        if (event.inputTokens !== undefined)
          usage.inputTokens = (usage.inputTokens ?? 0) + event.inputTokens;
        if (event.outputTokens !== undefined)
          usage.outputTokens = (usage.outputTokens ?? 0) + event.outputTokens;
        if (event.costUsd !== undefined) usage.costUsd = (usage.costUsd ?? 0) + event.costUsd;
        active.usage = usage;
        return null;
      }
      case "limits": {
        const connectionId = active.session?.connectionId;
        if (connectionId) this.deps.onLimits?.(connectionId, event.limits);
        return null;
      }
      case "images_not_seen":
        this.insertItem(this.newNote("images_not_seen", event.text, owner));
        return null;
      case "rate_limit": {
        active.rateLimited = true;
        this.insertItem(this.newNote("rate_limited", event.message, owner, event.resetsAt ?? null));
        return null;
      }
      case "turn_end":
        if (event.status === "completed") return { status: "completed" };
        if (event.status === "interrupted") {
          return active.stop
            ? active.stop.outcome
            : {
                status: "failed",
                error: event.error ?? {
                  code: "interrupted",
                  message: "The engine stopped the turn.",
                },
              };
        }
        if (event.error?.code === "foreign_mcp" && active.session) {
          // The engine loaded MCP servers other than KivoBot's: that session must not be used.
          void this.disposeSession(active.session);
        }
        return {
          status: "failed",
          error: event.error ?? { code: "engine_error", message: "The engine reported an error." },
        };
    }
  }

  private onEngineApproval(
    active: ActiveRun,
    event: Extract<EngineEvent, { type: "approval_request" }>,
    now: number,
  ): void {
    this.endStream(active, "text", now);
    this.endStream(active, "reasoning", now);
    const ruled = this.broker.match(active.botId, event.toolKind, event.detail);
    const session = active.session;
    if (ruled && session) {
      this.auditRule(active, event.toolKind, ruled);
      session.engine
        .respondApproval(
          event.requestId,
          ruled === "allow" ? "allow" : "deny",
          ruled === "deny" ? "A rule for this bot refuses this." : undefined,
        )
        .catch((error) => {
          if (active.ended) return;
          this.deps.log.warn("approval.engine_answer_failed", {
            runId: active.runId,
            message: messageOf(error),
          });
          this.failNow(active, {
            status: "failed",
            error: {
              code: "engine_error",
              message: `The engine did not take the rule's answer: ${messageOf(error)}`,
            },
          });
        });
      return;
    }
    this.hub.commit((emit) => {
      const record = this.broker.openApproval(emit, {
        ...this.cardBase(active, now, "engine", event.requestId),
        origin: "engine",
        toolKind: event.toolKind,
        title: event.title,
        detail: event.detail,
        warning: event.warning ?? null,
        canAlwaysAllow: event.canAlwaysAllow,
        callId: event.callId,
      });
      active.engineCards.set(event.requestId, { id: record.id, kind: "approval" });
      this.syncRunStatus(active, emit);
      this.refreshBot(active.botId, emit, now);
    });
    // A run that waits for the user frees its slot, so queued work can start (master plan 4.5).
    this.pump();
  }

  private onEngineQuestion(
    active: ActiveRun,
    event: Extract<EngineEvent, { type: "question_request" }>,
    now: number,
  ): void {
    this.endStream(active, "text", now);
    this.endStream(active, "reasoning", now);
    const record = this.store.runs.get(active.runId);
    const handler = this.helperQuestions;
    this.hub.commit((emit) => {
      const opened = this.broker.openQuestion(emit, {
        ...this.cardBase(active, now, "engine", event.requestId),
        questions: event.questions,
        // A helper's question goes to its bot first (master plan 4.20).
        ...(active.isChild && handler && record
          ? { offer: (question: Question) => handler(question, record) }
          : {}),
      });
      active.engineCards.set(event.requestId, { id: opened.id, kind: "question" });
      this.syncRunStatus(active, emit);
      this.refreshBot(active.botId, emit, now);
    });
    this.pump();
  }

  private finish(active: ActiveRun, outcome: Outcome): void {
    if (active.ended) return;
    active.ended = true;
    if (active.persistTimer !== null) this.clock.clearTimeout(active.persistTimer);
    if (active.graceTimer !== null) this.clock.clearTimeout(active.graceTimer);
    if (active.progress?.timer != null) this.clock.clearTimeout(active.progress.timer);
    active.watch.stop();
    if (this.closed) return;

    this.active.delete(active.runId);
    if (this.activeByBot.get(active.botId) === active) this.activeByBot.delete(active.botId);
    if (!active.isChild) {
      this.restState.set(
        active.botId,
        outcome.status === "completed" ? "done" : outcome.status === "failed" ? "error" : "idle",
      );
    }

    const now = this.clock.now();
    const owner = this.owner(active);
    const settled: Array<[OpenCard, CardOutcome]> = [];
    this.hub.commit((emit) => {
      this.endStream(active, "reasoning", now);
      this.endStream(active, "text", now);
      this.failOpenTools(active, emit, now);
      for (const { id } of active.engineCards.values()) {
        const card = this.broker.close(emit, id, "cancelled");
        if (card) settled.push([card, { status: "cancelled" }]);
      }
      active.engineCards.clear();
      // A tool's card outlives a run that completed. A run that was stopped or failed while
      // it waited on one takes it along.
      for (const cardId of active.heldTools.keys()) {
        if (outcome.status === "completed") {
          this.broker.detach(cardId);
          continue;
        }
        const card = this.broker.close(emit, cardId, "cancelled");
        if (card) settled.push([card, { status: "cancelled" }]);
      }
      active.heldTools.clear();

      const current = this.store.runs.get(active.runId);
      if (current) {
        this.checkTransition(current.status, outcome.status, active.runId);
        const run: RunRecord = {
          ...current,
          status: outcome.status,
          endedAt: iso(now),
          error: outcome.error ?? null,
          usage: active.usage ?? current.usage,
          attempt: active.attempt,
        };
        this.store.runs.update(run);
        emit({ type: "run.updated", run: toRun(run) });
      }

      const note = active.stop?.note ?? null;
      if (outcome.status === active.stop?.outcome.status && note) {
        const item = this.newNote(
          note.kind,
          note.text,
          owner,
          note.kind === "card_expired" ? active.runId : null,
        );
        this.store.items.insert(item);
        emit({ type: "item.added", item });
      }
      if (outcome.status === "failed" && !active.rateLimited) {
        const item = this.newNote(
          "run_failed",
          outcome.error?.message ?? "The run failed.",
          owner,
          outcome.error?.code ?? null,
        );
        this.store.items.insert(item);
        emit({ type: "item.added", item });
      }
      this.endProgress(active, outcome.status, emit, now);
      this.refreshBot(active.botId, emit, now, true);
    });
    for (const [card, result] of settled) card.settle(result);

    if (active.isChild) {
      if (active.session) void this.disposeSession(active.session);
      this.childSessions.delete(active.runId);
    } else if (this.sessions.has(active.botId)) {
      const botId = active.botId;
      this.supervisor.scheduleIdle(botId, () => {
        if (!this.activeByBot.has(botId)) void this.closeSession(botId, null);
      });
    }
    // Stopping a run stops its helpers. So does a run that fails or expires (master plan 4.20).
    if (outcome.status !== "completed") this.stopChildren(active.runId);
    this.supervisor.syncKeepAwake(this.active.size);
    this.release(active.runId);
    this.pump();
  }

  private failOpenTools(active: ActiveRun, emit: Emit, now: number): void {
    for (const tool of active.tools.values()) {
      const item: ToolCallItem = { ...tool.item, status: "failed", updatedAt: iso(now) };
      this.store.items.update(item);
      emit({ type: "item.updated", item });
    }
    active.tools.clear();
  }

  // ---- run status ----

  private waitsOnCard(active: ActiveRun): boolean {
    return active.engineCards.size > 0 || active.heldTools.size > 0;
  }

  /** The run's status from the cards it waits on. The watchdog runs only while it works. */
  private syncRunStatus(active: ActiveRun, emit: Emit): void {
    if (active.ended || active.status === "starting") return;
    const kinds = [
      ...[...active.engineCards.values()].map((c) => c.kind),
      ...active.heldTools.values(),
    ];
    const next: RunStatus = kinds.includes("approval")
      ? "waiting_approval"
      : kinds.includes("question")
        ? "waiting_user"
        : "running";
    this.setRunStatus(active, next, emit);
    if (next !== "running" || active.waitingCount > 0) active.watch.pause();
    else active.watch.resume();
  }

  private setRunStatus(active: ActiveRun, status: RunStatus, emit: Emit): void {
    active.status = status;
    const current = this.store.runs.get(active.runId);
    if (!current || current.status === status) return;
    this.checkTransition(current.status, status, active.runId);
    const run: RunRecord = { ...current, status };
    this.store.runs.update(run);
    emit({ type: "run.updated", run: toRun(run) });
  }

  private checkTransition(from: RunStatus, to: RunStatus, runId: string): void {
    if (!canTransition(from, to)) this.deps.log.error("run.bad_transition", { runId, from, to });
  }

  /**
   * A queued user message moves to the end of the chat when its run starts: `queued` turns
   * false and `createdAt` becomes the start time, so it sorts after the reply it waited for.
   */
  private unqueueItem(record: RunRecord, emit: Emit, now: number, move: boolean): void {
    if (record.trigger !== "user" || record.triggerRef === null) return;
    const item = this.store.items.get(record.triggerRef);
    if (item?.kind !== "user_message" || !item.queued) return;
    const createdAt = move ? iso(this.itemTime(item.botId, true)) : item.createdAt;
    const updated: Item = { ...item, queued: false, createdAt, updatedAt: iso(now) };
    this.store.items.update(updated);
    emit({ type: "item.updated", item: updated });
  }

  // ---- items ----

  private streamsOf(
    active: ActiveRun,
  ): Array<Stream<BotMessageItem | ReasoningItem | ToolCallItem>> {
    const streams: Array<Stream<BotMessageItem | ReasoningItem | ToolCallItem>> = [];
    if (active.text) streams.push(active.text);
    if (active.reasoning) streams.push(active.reasoning);
    for (const tool of active.tools.values()) streams.push(tool);
    return streams;
  }

  private appendStream(active: ActiveRun, kind: "text" | "reasoning", text: string): void {
    let itemId: string;
    if (kind === "text") {
      if (!active.text) {
        const item = this.newItem("bot_message", this.owner(active), { text: "", streaming: true });
        this.insertItem(item);
        active.text = { item, dirty: false };
      }
      active.text.item = { ...active.text.item, text: active.text.item.text + text };
      active.text.dirty = true;
      itemId = active.text.item.id;
    } else {
      if (!active.reasoning) {
        const item = this.newItem("reasoning", this.owner(active), { text: "", streaming: true });
        this.insertItem(item);
        active.reasoning = { item, dirty: false };
      }
      active.reasoning.item = { ...active.reasoning.item, text: active.reasoning.item.text + text };
      active.reasoning.dirty = true;
      itemId = active.reasoning.item.id;
    }
    this.hub.live({ type: "item.delta", itemId, append: text });
  }

  private insertItem(item: Item): void {
    this.hub.commit((emit) => {
      this.store.items.insert(item);
      emit({ type: "item.added", item });
    });
  }

  /** Ends the open text or reasoning block. `text` is the engine's final text, when it sent one. */
  private endStream(
    active: ActiveRun,
    kind: "text" | "reasoning",
    now: number,
    text?: string,
  ): void {
    const stream = active[kind];
    if (kind === "text") active.text = null;
    else active.reasoning = null;
    if (!stream && (text === undefined || text.length === 0)) return;
    this.hub.commit((emit) => {
      let item: BotMessageItem | ReasoningItem;
      if (stream) {
        item = {
          ...stream.item,
          text: text ?? stream.item.text,
          streaming: false,
          updatedAt: iso(now),
        };
        this.store.items.update(item);
        emit({ type: "item.updated", item });
      } else {
        item =
          kind === "text"
            ? this.newItem("bot_message", this.owner(active), {
                text: text ?? "",
                streaming: false,
              })
            : this.newItem("reasoning", this.owner(active), { text: text ?? "", streaming: false });
        this.store.items.insert(item);
        emit({ type: "item.added", item });
      }
      // A helper's message is not the bot's: it sets no preview and no unread. Nor does a
      // message in a group chat, which sets the group's (M2, T41).
      if (
        item.kind === "bot_message" &&
        !active.isChild &&
        active.groupId === null &&
        item.text.trim().length > 0
      ) {
        const bot = this.store.bots.get(active.botId);
        if (bot) {
          this.setBot(
            bot.id,
            { preview: previewOf(item.text), unread: bot.status.unread + 1 },
            emit,
            now,
            true,
          );
        }
      }
    });
  }

  private schedulePersist(active: ActiveRun): void {
    if (active.persistTimer !== null) this.clock.clearTimeout(active.persistTimer);
    active.persistTimer = this.clock.setTimeout(() => {
      active.persistTimer = null;
      if (active.ended) return;
      this.persist(active);
      this.schedulePersist(active);
    }, this.deps.persistMs ?? 1_000);
  }

  /** Saves streaming text and tool output without an event (master plan 6.3). */
  private persist(active: ActiveRun): void {
    const streams = this.streamsOf(active).filter((s) => s.dirty);
    if (streams.length === 0) return;
    this.store.tx(() => {
      for (const stream of streams) {
        this.store.items.update(stream.item);
        stream.dirty = false;
      }
    });
  }

  // ---- engine sessions ----

  private reusable(live: LiveSession | undefined, bot: Bot): live is LiveSession {
    return (
      live !== undefined &&
      !live.dead &&
      !this.staleInstructions.has(bot.id) &&
      live.connectionId === bot.connectionId &&
      live.workspacePath === bot.workspacePath &&
      live.model === bot.model &&
      live.effort === bot.effort &&
      live.mode === bot.permissionMode
    );
  }

  /** The bot's own session: reused while its settings match, else opened (resuming). */
  private async ensureSession(bot: Bot, connection: Connection): Promise<LiveSession> {
    const live = this.sessions.get(bot.id);
    if (this.reusable(live, bot)) return live;
    if (live) await this.disposeSession(live);

    const adapter = this.deps.adapters.adapterFor(connection);
    if (!adapter)
      throw new CoreError(
        "engine_unavailable",
        `${connection.label} is not available in this build.`,
      );
    const now = this.clock.now();
    let record = this.store.sessions.current(bot.id, "bot");
    if (
      record &&
      (record.connectionId !== connection.id || record.workspacePath !== bot.workspacePath)
    ) {
      this.store.sessions.end(record.id, iso(now), "changed");
      record = null;
    }
    if (!record) {
      record = {
        id: newId(now),
        botId: bot.id,
        connectionId: connection.id,
        workspacePath: bot.workspacePath,
        engineSessionId: null,
        scope: "bot",
        parentRunId: null,
        startedAt: iso(now),
        endedAt: null,
        endReason: null,
      };
      this.store.sessions.insert(record);
    }
    return this.open(adapter, {
      key: bot.id,
      bot,
      connection,
      sessionId: record.id,
      resumeId: record.engineSessionId,
      model: bot.model,
      effort: bot.effort,
      mode: bot.permissionMode,
      instructions: this.instructionsFor(bot),
      scope: "bot",
    });
  }

  /** A child run's own session, in the bot's folder. It is closed when the run ends. */
  private async openChildSession(
    active: ActiveRun,
    bot: Bot,
    connection: Connection,
    spec: ChildSpec,
  ): Promise<LiveSession> {
    const adapter = this.deps.adapters.adapterFor(connection);
    if (!adapter)
      throw new CoreError(
        "engine_unavailable",
        `${connection.label} is not available in this build.`,
      );
    const now = this.clock.now();
    const record = {
      id: newId(now),
      botId: bot.id,
      connectionId: connection.id,
      workspacePath: bot.workspacePath,
      engineSessionId: null,
      scope: "helper" as const,
      parentRunId: active.parentRunId,
      startedAt: iso(now),
      endedAt: null,
      endReason: null,
    };
    this.store.sessions.insert(record);
    return this.open(adapter, {
      key: `run:${active.runId}`,
      bot,
      connection,
      sessionId: record.id,
      resumeId: null,
      model: spec.model,
      effort: spec.effort,
      mode: spec.mode,
      instructions: spec.instructions,
      scope: "helper",
    });
  }

  private async open(
    adapter: NonNullable<ReturnType<AdapterRegistry["adapterFor"]>>,
    o: {
      key: string;
      bot: Bot;
      connection: Connection;
      sessionId: string;
      resumeId: string | null;
      model: string | null;
      effort: string | null;
      mode: PermissionMode;
      instructions: string;
      scope: "bot" | "helper";
    },
  ): Promise<LiveSession> {
    const token = this.deps.support.issueToken(o.bot.id, o.sessionId, o.scope);
    let created: LiveSession | null = null;
    let engine: EngineSession;
    try {
      engine = await adapter.openSession({
        botId: o.bot.id,
        cwd: o.bot.workspacePath,
        resumeId: o.resumeId,
        binaryPath: o.connection.binaryPath,
        model: o.model,
        effort: o.effort,
        mode: o.mode,
        instructions: o.instructions,
        // A helper gets only the brief (master plan 4.20): no project instructions either.
        loadProjectInstructions: o.scope === "helper" ? false : o.bot.loadProjectInstructions,
        mcp: { ...this.deps.support.mcp(), token },
        env: this.deps.support.engineEnv(o.connection),
        onExit: (reason) => {
          if (created) this.onSessionExit(created, reason);
        },
      });
    } catch (error) {
      this.deps.support.revokeToken(token);
      throw error;
    }
    created = {
      key: o.key,
      botId: o.bot.id,
      sessionId: o.sessionId,
      connectionId: o.connection.id,
      workspacePath: o.bot.workspacePath,
      model: o.model,
      reportedModel: null,
      effort: o.effort,
      mode: o.mode,
      engine,
      token,
      dead: false,
      child: o.scope === "helper",
    };
    this.sessions.set(o.key, created);
    if (o.scope === "bot") this.staleInstructions.delete(o.key);
    this.supervisor.track(o.sessionId, engine, { botId: o.bot.id, connectionId: o.connection.id });
    return created;
  }

  /** The engine process ended. A run still waiting on it fails after one second. */
  private onSessionExit(live: LiveSession, reason: ExitReason): void {
    const wasDead = live.dead;
    live.dead = true;
    if (this.sessions.get(live.key) === live) this.sessions.delete(live.key);
    if (!wasDead) {
      this.deps.support.revokeToken(live.token);
      this.supervisor.untrack(live.sessionId);
    }
    if (reason.kind === "disposed") return;
    this.deps.log.warn("session.exited", {
      botId: live.botId,
      kind: reason.kind,
      code: reason.kind === "exited" ? reason.code : null,
    });
    const active = [...this.active.values()].find((a) => a.session === live);
    if (!active) return;
    this.clock.setTimeout(() => {
      if (active.ended || active.session !== live) return;
      active.forcedOutcome = {
        status: "failed",
        error: {
          code: "engine_exited",
          message: reason.kind === "exited" ? "The engine stopped unexpectedly." : reason.message,
        },
      };
      active.forceEnd?.();
    }, 1_000);
  }

  // ---- the bot's status ----

  /**
   * Writes the bot's status from what is open and running: a card that waits for the user
   * puts it under Needs you, its own run shows what that run does, and a working helper shows
   * "Helper on {model}: {activity}" (master plan 4.20).
   */
  private refreshBot(botId: string, emit: Emit | null, now: number, touch = false): void {
    const bot = this.store.bots.get(botId);
    if (!bot) return;
    const cards = this.broker.cardsOf(botId).filter((c) => c.status === "pending");
    const main = this.activeByBot.get(botId) ?? null;
    const children = [...this.active.values()].filter((a) => a.isChild && a.botId === botId);
    const working = (a: ActiveRun) =>
      a.waitingCount === 0 && (a.status === "starting" || a.status === "running");
    let state: BotState;
    let activity: string | null;
    const approval = cards.find((c) => c.kind === "approval");
    if (approval) {
      state = "waiting_approval";
      activity = approval.title;
    } else if (cards.length > 0) {
      state = "waiting_user";
      activity = null;
    } else if (main && working(main)) {
      const blocked = main.watch.isBlocked();
      // A progress line (T52b) means the bot is working on what it says, between tools too.
      state = blocked ? "blocked" : main.progress ? "working" : main.state;
      activity = blocked ? BLOCKED_ACTIVITY : (main.progress?.item.text ?? main.activity);
    } else if (children.some(working)) {
      const child = children.find(working) as ActiveRun;
      const blocked = child.watch.isBlocked();
      state = blocked ? "blocked" : "working";
      activity = `Helper on ${child.label}: ${blocked ? BLOCKED_ACTIVITY.toLowerCase() : (child.activity ?? child.title ?? "working")}`;
    } else if (main) {
      state = "thinking";
      activity = null;
    } else if (children.length > 0) {
      state = "working";
      activity = `Helper on ${children[0]?.label}: waiting for an answer`;
    } else {
      state = this.restState.get(botId) ?? restingOf(bot.status.state);
      activity = this.memoryHeld.has(botId) ? MEMORY_ACTIVITY : null;
    }
    const needsYou = cards.length > 0 || this.needsYouSources.some((source) => source(botId));
    this.setBot(botId, { state, activity, needsYou }, emit, now, touch);
  }

  /**
   * Writes the bot's status. With `emit`, it also stores a `bot.updated` event. A change of
   * state or activity always goes out as a live `bot.activity`.
   */
  private setBot(
    botId: string,
    patch: Partial<BotStatus>,
    emit: Emit | null,
    now: number,
    activity = false,
  ): void {
    const bot = this.store.bots.get(botId);
    if (!bot) return;
    const status: BotStatus = { ...bot.status, ...patch };
    const next: Bot = {
      ...bot,
      status,
      updatedAt: iso(now),
      lastActivityAt: activity ? iso(now) : bot.lastActivityAt,
    };
    this.store.bots.update(next);
    emit?.({ type: "bot.updated", bot: next });
    if (status.state !== bot.status.state || status.activity !== bot.status.activity) {
      this.hub.live({
        type: "bot.activity",
        botId,
        state: status.state,
        activity: status.activity,
      });
    }
  }

  // ---- helpers ----

  /**
   * The time for a new item of this bot: now, but never earlier than the bot's newest item,
   * so the chat keeps its order when a queued message has moved forward.
   */
  itemTime(botId: string, after = false): number {
    let last = this.lastItemAt.get(botId);
    if (last === undefined) {
      const latest = this.store.items.latestCreatedAt(botId);
      last = latest ? Date.parse(latest) : 0;
    }
    const at = Math.max(this.clock.now(), after ? last + 1 : last);
    this.lastItemAt.set(botId, at);
    return at;
  }

  private newItem<K extends Item["kind"]>(
    kind: K,
    owner: ItemOwner,
    fields: Parameters<typeof makeItem<K>>[2],
  ): Extract<Item, { kind: K }> {
    return makeItem(kind, owner, fields, this.itemTime(owner.botId));
  }

  private newNote(
    note: NoteKind,
    text: string,
    owner: ItemOwner,
    ref: string | null = null,
  ): Extract<Item, { kind: "note" }> {
    return makeNote(note, text, owner, this.itemTime(owner.botId), ref);
  }

  private owner(active: ActiveRun): ItemOwner {
    return {
      botId: active.botId,
      runId: active.runId,
      sessionId: active.session?.sessionId ?? null,
      fromHelper: active.isChild,
      groupId: active.groupId,
    };
  }

  /** Runs that hold a slot: working, and not marked as waiting (master plan 4.5). */
  private countRunning(): number {
    let n = 0;
    for (const active of this.active.values()) {
      if (WORKING_STATUSES.includes(active.status) && active.waitingCount === 0) n++;
    }
    return n;
  }

  private release(runId: string): void {
    const list = this.waiters.get(runId);
    this.waiters.delete(runId);
    for (const resolve of list ?? []) resolve();
  }
}

/**
 * A model id that only says "the provider picks", such as Claude Code's `default`. Until the
 * engine names the real model, status lines and cards name the provider instead.
 */
function isModelAlias(model: string): boolean {
  return model === "default";
}

/** What a helper's status line names: its model, or its provider while the model is unknown. */
function childLabel(model: string | null, connection: Connection | null | undefined): string {
  if (model && !isModelAlias(model)) return model;
  return connection ? (connection.displayName ?? connection.label) : "a helper";
}

function iso(ms: number): string {
  return new Date(ms).toISOString();
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function restingOf(state: BotState): BotState {
  return state === "done" || state === "error" ? state : "idle";
}

/** Why a run cannot start on this connection, or null when it can. */
export function connectionProblem(connection: Connection | null): string | null {
  if (!connection) return "This bot's provider was removed. Pick another one in the bot's details.";
  if (!connection.enabled) return `${connection.label} is switched off in Providers.`;
  if (connection.state === "connected" || connection.state === "untested_version") return null;
  if (connection.state === "not_installed")
    return `${connection.label} is not installed on this Mac.`;
  if (connection.state === "needs_sign_in") return `${connection.label} needs you to sign in.`;
  if (connection.state === "checking")
    return `${connection.label} is still being checked. Try again.`;
  return connection.error ?? `${connection.label} reported an error.`;
}

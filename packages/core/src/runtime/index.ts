import type { Approval, Question, Settings, SettingsPatch } from "@kivobot/contracts";
import { ApprovalBroker } from "../approvals";
import { BotService } from "../bots";
import { EventHub } from "../events";
import type { Flags } from "../permissions";
import {
  type AdapterRegistry,
  type Clock,
  type CoreStore,
  type Logger,
  type SessionSupport,
  silentLogger,
  toApproval,
  toQuestion,
} from "../ports";
import type { MemorySource } from "../prompt";
import { Orchestrator, type OrchestratorDeps } from "../runs";
import { applySettingsPatch, loadSettings, type Machine, saveSettings } from "../settings";
import { Supervisor, type SupervisorPorts } from "../supervisor";
import { type LimitsFile, UsageService } from "../usage";

export interface RuntimeDeps {
  store: CoreStore;
  clock: Clock;
  adapters: AdapterRegistry;
  support: SessionSupport;
  machine: Machine;
  workspaceRoot: string;
  log?: Logger;
  /**
   * The operating system for the supervisor: processes, memory pressure, keep-awake. The daemon
   * passes `systemSupervisorPorts()` from `@kivobot/core/supervisor`. Left out, they do nothing.
   */
  supervisor?: Partial<SupervisorPorts>;
  /** Feature flags. Left out, they come from Settings (`fullAutoAllowed`). */
  flags?: Flags;
  /** The memory files for the prompt. The daemon passes `fileMemorySource(dataDir)`. */
  memory?: MemorySource;
  /** Passed to the orchestrator. */
  instructions?: OrchestratorDeps["instructions"];
  turnContext?: OrchestratorDeps["turnContext"];
  /** Where the last usage limits of each provider are kept. Left out, in memory only. */
  limitsFile?: LimitsFile;
  /** Passed to the orchestrator: the full path of an attachment's stored copy (T37). */
  attachmentPath?: OrchestratorDeps["attachmentPath"];
  persistMs?: number;
  stopGraceMs?: number;
  silenceMs?: number;
  pressureRecheckMs?: number;
}

/** Core wired together: the event hub, settings, the supervisor, the broker, the orchestrator, and bots. */
export class Runtime {
  readonly store: CoreStore;
  readonly clock: Clock;
  readonly hub: EventHub;
  readonly supervisor: Supervisor;
  readonly broker: ApprovalBroker;
  readonly orchestrator: Orchestrator;
  readonly bots: BotService;
  readonly usage: UsageService;
  readonly log: Logger;
  readonly flags: Flags;
  private current: Settings;

  constructor(deps: RuntimeDeps) {
    this.store = deps.store;
    this.clock = deps.clock;
    this.log = deps.log ?? silentLogger;
    this.hub = new EventHub(deps.store, deps.clock, this.log);
    this.current = loadSettings(deps.store, deps.machine);
    // The user turns Full auto on in Settings (master plan 14).
    this.flags = deps.flags ?? { fullAutoAllowed: () => this.current.fullAutoAllowed };
    const settings = () => this.current;
    this.supervisor = new Supervisor({
      store: deps.store,
      clock: deps.clock,
      log: this.log,
      settings,
      ...(deps.supervisor ? { ports: deps.supervisor } : {}),
    });
    this.broker = new ApprovalBroker({ store: deps.store, clock: deps.clock, log: this.log });
    this.orchestrator = new Orchestrator({
      store: deps.store,
      clock: deps.clock,
      hub: this.hub,
      adapters: deps.adapters,
      support: deps.support,
      log: this.log,
      settings,
      supervisor: this.supervisor,
      broker: this.broker,
      flags: this.flags,
      onLimits: (connectionId, limits) => this.usage.report(connectionId, limits),
      ...(deps.memory ? { memory: deps.memory } : {}),
      ...(deps.instructions ? { instructions: deps.instructions } : {}),
      ...(deps.turnContext ? { turnContext: deps.turnContext } : {}),
      ...(deps.attachmentPath ? { attachmentPath: deps.attachmentPath } : {}),
      ...(deps.persistMs === undefined ? {} : { persistMs: deps.persistMs }),
      ...(deps.stopGraceMs === undefined ? {} : { stopGraceMs: deps.stopGraceMs }),
      ...(deps.silenceMs === undefined ? {} : { silenceMs: deps.silenceMs }),
      ...(deps.pressureRecheckMs === undefined
        ? {}
        : { pressureRecheckMs: deps.pressureRecheckMs }),
    });
    this.usage = new UsageService({
      store: deps.store,
      clock: deps.clock,
      hub: this.hub,
      log: this.log,
      settings,
      ...(deps.limitsFile ? { file: deps.limitsFile } : {}),
    });
    this.bots = new BotService({
      store: deps.store,
      clock: deps.clock,
      hub: this.hub,
      orchestrator: this.orchestrator,
      log: this.log,
      settings,
      workspaceRoot: deps.workspaceRoot,
      flags: this.flags,
    });
  }

  settings(): Settings {
    return this.current;
  }

  setSettings(patch: SettingsPatch): Settings {
    const next = applySettingsPatch(this.current, patch);
    this.hub.commit((emit) => saveSettings(this.store, emit, next));
    const resumed = this.current.paused && !next.paused;
    const raised = next.maxConcurrentRuns > this.current.maxConcurrentRuns;
    const keepAwake = next.keepAwake !== this.current.keepAwake;
    this.current = next;
    if (keepAwake) this.supervisor.syncKeepAwake(this.orchestrator.activeCount());
    if (resumed || raised) this.orchestrator.pump();
    return next;
  }

  /**
   * `app.snapshot`: everything the app needs to draw itself. Cards are the ones waiting for
   * the user, so a helper's question that its bot has first (`with_bot`) is left out.
   */
  snapshot(): {
    settings: Settings;
    bots: ReturnType<CoreStore["bots"]["list"]>;
    connections: ReturnType<CoreStore["connections"]["list"]>;
    approvals: Approval[];
    questions: Question[];
    lastSeq: number;
  } {
    return this.store.tx(() => ({
      settings: this.current,
      bots: this.store.bots.list(),
      connections: this.store.connections.list(),
      approvals: this.store.approvals.listByStatus(["pending"]).map(toApproval),
      questions: this.store.questions.listByStatus(["pending"]).map(toQuestion),
      lastSeq: this.hub.lastSeq(),
    }));
  }

  /** Startup: recover runs that a restart cut off, kill leftover engines, then start queued work. */
  start(): void {
    this.orchestrator.recover();
  }

  async stop(): Promise<void> {
    await this.orchestrator.shutdown();
  }
}

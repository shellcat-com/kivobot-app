// The Updates dialog's daemon side (M2, T51, ADR 0024): the rows, the check for the newest
// versions, and the job that updates programs one after another. An update starts only from
// `begin`, which only the user's click calls (`updates.start`).

import {
  compareVersions,
  type PackageNameReader,
  UPDATE_TOOLS,
  updateArgvFor,
  updateInfoFor,
  updateMethodFor,
  type VersionSource,
} from "@kivobot/connections/versions";
import type { Settings, UpdateMethod, UpdateRow, UpdateRowStatus } from "@kivobot/contracts";
import { CoreError } from "@kivobot/core/errors";
import type { EventHub } from "@kivobot/core/events";
import { newId } from "@kivobot/core/ids";
import type { Clock, CoreStore, Logger, RunRecord, TimerId } from "@kivobot/core/ports";
import { ACTIVE_STATUSES, type Orchestrator } from "@kivobot/core/runs";
import { DailyCheck } from "./daily";
import { connectionOfRun, UpdateGate } from "./gate";
import {
  type ActiveUpdate,
  refusal,
  runningAsRoot,
  startUpdate,
  UpdateLog,
  type UpdateSpawner,
  updateEnv,
} from "./runner";
import { ownUid, tempDirs, updaterRefusal } from "./trust";

/**
 * An update waits this long for the bots working on its program. Then that row is cancelled
 * and its gate opens, so a run that never ends cannot hold every later run on the program.
 */
export const IDLE_WAIT_MS = 15 * 60 * 1000;

/** Where T40 keeps the newest version per provider (`@kivobot/connections`, launch.ts). */
export const LATEST_KEY = "connections.latest";
/** When the newest versions were last read, in ms. */
export const CHECKED_AT_KEY = "updates.checkedAt";
export const KIVOBOT_ROW = "kivobot";

/** One installed program that has update info. */
export interface Program {
  /** The catalog id. */
  rowId: string;
  connectionId: string;
  label: string;
  version: string | null;
  /** The path the program was found at, and the real file behind it. */
  binaryPath: string;
  realPath: string;
}

export const METHOD_LABELS: Record<UpdateMethod, string> = {
  npm: "Installed with npm",
  brew: "Homebrew",
  brew_cask: "Homebrew cask",
  uv: "uv",
  pipx: "pipx",
  self: "Its own updater",
  none: "Unknown",
};

export interface UpdateServiceDeps {
  store: CoreStore;
  hub: EventHub;
  clock: Clock;
  log: Logger;
  orchestrator: Pick<Orchestrator, "addGate" | "pump" | "instructionsChanged" | "stopRun">;
  settings(): Settings;
  /** The installed programs, in the Providers order. */
  programs(): Program[];
  /** Reads a provider's version again after its update. */
  recheck(connectionId: string): Promise<void>;
  /** Reads a program's newest version. Left out: no registry request (tests, dev). */
  latestVersion?: ((source: VersionSource) => Promise<string | null>) | undefined;
  /** The PATH the engines are found on. */
  path(): Promise<string>;
  /** The engines' environment, without API-key variables or Keychain values. */
  env(): Record<string, string>;
  spawner: UpdateSpawner;
  dataDir: string;
  home: string;
  /** KivoBot's own version. */
  version: string;
  which?: (command: string, path: string) => string | null;
  asRoot?: () => boolean;
  timeoutMs?: number;
  graceMs?: number;
  /** How long an update waits for working bots. Default `IDLE_WAIT_MS`. */
  idleWaitMs?: number;
  /** The folder new bot workspaces are made in. No updater inside it is run. */
  workspaceRoot?: string;
  /** For tests. Reads a package.json's name. Default: the file system. */
  readPackageName?: PackageNameReader;
  /** For tests. Why a file may not run as an updater, or null. Default: `updaterRefusal`. */
  updaterRefusal?: (binaryPath: string) => string | null;
}

interface Planned {
  program: Program;
  /** What runs, with the package manager's full path. */
  argv: string[];
  method: UpdateMethod;
  latest: string | null;
}

interface Job {
  id: string;
  queue: string[];
  planned: Map<string, Planned>;
  current: { rowId: string; active: ActiveUpdate } | null;
  cancelled: boolean;
  /** Ends a wait for working bots early, on cancel. */
  wake: (() => void) | null;
}

interface Plan {
  program: Program;
  method: UpdateMethod;
  /** The command as shown. */
  shown: string[] | null;
  /** The command as run, or null when it cannot run. */
  runnable: string[] | null;
  missingTool: string | null;
  /** Why the program's own updater is not run, or null. */
  blocked: string | null;
}

export class UpdateService {
  readonly gate: UpdateGate;
  private readonly daily: DailyCheck;
  private readonly state = new Map<string, { status: UpdateRowStatus; message: string | null }>();
  private readonly logs = new Map<string, string>();
  private job: Job | null = null;
  private driving = false;
  private checking: Promise<void> | null = null;
  private pathValue: string | null = null;
  private removeGate: (() => void) | null = null;
  private unsubscribe: (() => void) | null = null;
  /** The setting as the last `settings.updated` said, which comes before `settings()` has it. */
  private dailyOn: boolean | null = null;
  private emitQueued = false;

  constructor(private readonly deps: UpdateServiceDeps) {
    this.gate = new UpdateGate({ store: deps.store, hub: deps.hub });
    this.daily = new DailyCheck({
      clock: deps.clock,
      log: deps.log,
      enabled: () => this.dailyOn ?? deps.settings().updates.dailyCheck,
      lastCheck: () => this.checkedAtMs(),
      check: () => this.readLatest(),
    });
  }

  /** Adds the gate. Before `runtime.start()`, so recovered queued runs see it. */
  attach(): void {
    this.removeGate ??= this.deps.orchestrator.addGate(this.gate.gate);
  }

  /** Starts the daily check, and follows the setting. */
  start(): void {
    this.attach();
    this.dailyOn = this.deps.settings().updates.dailyCheck;
    this.daily.start();
    this.unsubscribe = this.deps.hub.subscribe({
      event: (_seq, event) => {
        // A provider was found, checked, or removed: its row and version may have changed.
        if (event.type === "connection.updated" || event.type === "connection.removed") {
          this.emitSoon();
          return;
        }
        if (event.type !== "settings.updated") return;
        if (event.settings.updates.dailyCheck === this.dailyOn) return;
        this.dailyOn = event.settings.updates.dailyCheck;
        this.daily.schedule();
      },
      live: () => {},
    });
  }

  /** Stops the daily check and any update, and removes the gate. */
  async stop(): Promise<void> {
    this.daily.stop();
    this.unsubscribe?.();
    this.unsubscribe = null;
    const job = this.job;
    if (job) {
      this.cancel(job.id);
      await job.current?.active.done.catch(() => {});
    }
    this.removeGate?.();
    this.removeGate = null;
  }

  // ---- reads ----

  async list(): Promise<{ rows: UpdateRow[]; checkedAt: string | null; jobId: string | null }> {
    const rows = await this.rows();
    // The Providers check (T40) reads newest versions too; the newest read of either counts.
    const reads = Object.values(this.latestCache())
      .map((entry) => entry?.at)
      .filter((at): at is number => typeof at === "number");
    const at = Math.max(this.checkedAtMs() ?? -1, ...reads);
    return {
      rows,
      checkedAt: at < 0 ? null : new Date(at).toISOString(),
      jobId: this.job?.id ?? null,
    };
  }

  /** Reads the newest versions again, then answers as `list`. It never runs an update. */
  async check(): Promise<Awaited<ReturnType<UpdateService["list"]>>> {
    await this.readLatest();
    this.daily.schedule();
    return this.list();
  }

  /** The full output of a program's last update, or null. */
  logPath(rowId: string): string | null {
    return this.logs.get(rowId) ?? null;
  }

  // ---- the check ----

  /**
   * Reads each program's newest version from its registry, into the cache the Providers
   * screen reads too. Throws when no registry answered. Only reads; never spawns.
   */
  readLatest(): Promise<void> {
    this.checking ??= this.readAll().finally(() => {
      this.checking = null;
    });
    return this.checking;
  }

  private async readAll(): Promise<void> {
    const read = this.deps.latestVersion;
    const sources = this.deps
      .programs()
      .map((p) => ({ p, source: updateInfoFor(p.rowId)?.source ?? null }))
      .filter((x): x is { p: Program; source: VersionSource } => x.source !== null);
    if (!read || sources.length === 0) {
      this.emit();
      return;
    }
    const results = await Promise.all(
      sources.map(async ({ p, source }) => ({ p, version: await read(source).catch(() => null) })),
    );
    const now = this.deps.clock.now();
    let answered = 0;
    const cache = this.latestCache();
    for (const { p, version } of results) {
      if (version === null) continue;
      answered++;
      cache[p.connectionId] = { version, at: now };
    }
    if (answered === 0) {
      this.emit();
      throw new CoreError(
        "engine_unavailable",
        "Could not check for updates. The package registries did not answer.",
      );
    }
    this.deps.store.meta.set(LATEST_KEY, JSON.stringify(cache));
    this.deps.store.meta.set(CHECKED_AT_KEY, String(now));
    // Outcomes of updates that have ended give way to the new versions.
    for (const [rowId, s] of this.state) {
      if (!this.inJob(rowId) && s.status !== "running" && s.status !== "waiting")
        this.state.delete(rowId);
    }
    this.emit();
  }

  private latestCache(): Record<string, { version: string; at: number }> {
    try {
      const raw = JSON.parse(this.deps.store.meta.get(LATEST_KEY) ?? "{}");
      return typeof raw === "object" && raw !== null ? raw : {};
    } catch {
      return {};
    }
  }

  private checkedAtMs(): number | null {
    const raw = Number(this.deps.store.meta.get(CHECKED_AT_KEY) ?? Number.NaN);
    return Number.isFinite(raw) ? raw : null;
  }

  // ---- rows ----

  private async enginePath(): Promise<string> {
    this.pathValue ??= await this.deps.path();
    return this.pathValue;
  }

  private plan(program: Program, path: string): Plan {
    const readName = this.deps.readPackageName;
    const method = updateMethodFor(program.rowId, program.realPath, readName);
    const shown = updateArgvFor(program.rowId, program.realPath, program.binaryPath, readName);
    let runnable = shown;
    let missingTool: string | null = null;
    let blocked: string | null = null;
    const first = shown?.[0];
    if (shown && method === "self") {
      // The first word is a file on disk, not a package manager: is it safe to start?
      blocked = this.updaterRefusal(program.binaryPath);
      if (blocked) runnable = null;
    } else if (shown && first && (UPDATE_TOOLS as readonly string[]).includes(first)) {
      const which = this.deps.which ?? ((cmd: string, p: string) => Bun.which(cmd, { PATH: p }));
      const found = which(first, path);
      if (found) runnable = [found, ...shown.slice(1)];
      else {
        runnable = null;
        missingTool = first;
      }
    }
    return { program, method, shown, runnable, missingTool, blocked };
  }

  /** Why the file at `binaryPath` may not run as its program's updater, or null. */
  private updaterRefusal(binaryPath: string): string | null {
    if (this.deps.updaterRefusal) return this.deps.updaterRefusal(binaryPath);
    const { store, dataDir, workspaceRoot } = this.deps;
    return updaterRefusal(binaryPath, {
      forbidden: [
        ...store.bots.list().map((bot) => bot.workspacePath),
        ...(workspaceRoot ? [workspaceRoot] : []),
        dataDir,
        ...tempDirs(),
      ],
      uid: ownUid(),
    });
  }

  async rows(): Promise<UpdateRow[]> {
    const programs = this.deps.programs();
    // The PATH costs a login shell the first time, so only when there is a program.
    const path = programs.length > 0 ? await this.enginePath() : "";
    return [this.kivobotRow(), ...programs.map((p) => this.row(this.plan(p, path)))];
  }

  private kivobotRow(): UpdateRow {
    return {
      id: KIVOBOT_ROW,
      label: "KivoBot",
      currentVersion: this.deps.version,
      latestVersion: null,
      method: "none",
      methodLabel: "The Mac app",
      command: null,
      status: "unknown",
      message: "Updates for KivoBot come with the Mac app.",
      canUpdate: false,
    };
  }

  private row(plan: Plan): UpdateRow {
    const { program } = plan;
    const latest = this.latestCache()[program.connectionId]?.version ?? null;
    const current = program.version;
    const held = this.state.get(program.rowId);
    let status: UpdateRowStatus;
    let message: string | null = null;
    if (held) {
      status = held.status;
      message = held.message;
      if (status === "waiting") {
        const bots = this.workingBots([program.connectionId]).length;
        if (bots > 0) message = `Waiting for ${bots === 1 ? "1 bot" : `${bots} bots`} to finish.`;
      }
    } else if (current && latest) {
      status = compareVersions(latest, current) > 0 ? "available" : "up_to_date";
    } else {
      status = "unknown";
    }
    if (status === "available" || status === "unknown") {
      if (plan.missingTool) {
        message = `${plan.missingTool} is not on this Mac's PATH, so KivoBot cannot run this update.`;
      } else if (plan.blocked) {
        message = plan.blocked;
      } else if (!plan.shown) {
        message = "KivoBot does not know how this was installed. Use the steps on its website.";
      }
    }
    const retry = ["available", "failed", "timed_out", "cancelled"].includes(status);
    return {
      id: program.rowId,
      label: program.label,
      currentVersion: current,
      latestVersion: latest,
      method: plan.method,
      methodLabel: METHOD_LABELS[plan.method],
      command: plan.shown ? plan.shown.join(" ") : null,
      status,
      message,
      canUpdate: retry && plan.runnable !== null,
    };
  }

  /** One `updates.changed` for a burst of provider events. */
  private emitSoon(): void {
    if (this.emitQueued) return;
    this.emitQueued = true;
    queueMicrotask(() => {
      this.emitQueued = false;
      this.emit();
    });
  }

  private emit(): void {
    void this.rows()
      .then((rows) =>
        this.deps.hub.live({ type: "updates.changed", rows, jobId: this.job?.id ?? null }),
      )
      .catch((error) => this.deps.log.warn("updates.emit_failed", { message: String(error) }));
  }

  // ---- runs on a program ----

  private activeRuns(connectionIds: readonly string[]): RunRecord[] {
    return this.deps.store.runs
      .listByStatus(ACTIVE_STATUSES)
      .filter((run) => connectionIds.includes(connectionOfRun(this.deps.store, run) ?? ""));
  }

  private workingBots(connectionIds: readonly string[]): string[] {
    return [...new Set(this.activeRuns(connectionIds).map((run) => run.botId))];
  }

  // ---- the job ----

  private inJob(rowId: string): boolean {
    const job = this.job;
    return !!job && (job.queue.includes(rowId) || job.current?.rowId === rowId);
  }

  /**
   * The user clicked Update or Update all. The rows join the job in this order. Each waits
   * for the runs on its program, unless `stopRunning` stops them now. From now until each
   * update ends, the gate holds new runs on that program.
   */
  async begin(
    ids: readonly string[],
    stopRunning: boolean,
  ): Promise<{ jobId: string; waitingForBots: string[] }> {
    const asRoot = (this.deps.asRoot ?? runningAsRoot)();
    if (asRoot) throw new CoreError("invalid", refusal([], true) as string);
    const path = await this.enginePath();
    const programs = new Map(this.deps.programs().map((p) => [p.rowId, p]));
    const chosen: Planned[] = [];
    for (const id of new Set(ids)) {
      if (id === KIVOBOT_ROW) {
        throw new CoreError("invalid", "Updates for KivoBot come with the Mac app.");
      }
      const program = programs.get(id);
      if (!program) throw new CoreError("not_found", "That program is not installed.");
      const plan = this.plan(program, path);
      if (!plan.runnable) {
        throw new CoreError(
          "invalid",
          plan.blocked ?? `${program.label} cannot be updated from KivoBot.`,
        );
      }
      const refused = refusal(plan.runnable, false);
      if (refused) throw new CoreError("invalid", refused);
      const latest = this.latestCache()[program.connectionId]?.version ?? null;
      chosen.push({ program, argv: plan.runnable, method: plan.method, latest });
    }
    let job = this.job;
    // A job being cancelled takes no new rows: they start a new job.
    if (!job || job.cancelled) {
      job = {
        id: newId(this.deps.clock.now()),
        queue: [],
        planned: new Map(),
        current: null,
        cancelled: false,
        wake: null,
      };
      this.job = job;
    }
    for (const planned of chosen) {
      const { rowId, connectionId, label } = planned.program;
      if (this.inJob(rowId)) continue;
      job.queue.push(rowId);
      job.planned.set(rowId, planned);
      this.state.set(rowId, { status: "waiting", message: null });
      this.gate.hold(connectionId, label);
    }
    const connectionIds = chosen.map((p) => p.program.connectionId);
    const waitingForBots = this.workingBots(connectionIds);
    if (stopRunning) {
      for (const run of this.activeRuns(connectionIds)) this.deps.orchestrator.stopRun(run.id);
    }
    this.deps.log.info("updates.started", { jobId: job.id, rows: chosen.length, stopRunning });
    this.emit();
    void this.drive();
    return { jobId: job.id, waitingForBots };
  }

  /** Stops the running update and cancels the rest. */
  cancel(jobId: string): void {
    const job = this.job;
    if (!job || job.id !== jobId) return;
    job.cancelled = true;
    job.current?.active.cancel();
    for (const rowId of job.queue) {
      this.state.set(rowId, { status: "cancelled", message: "Cancelled." });
      const planned = job.planned.get(rowId);
      if (planned) this.gate.release(planned.program.connectionId);
    }
    job.queue = [];
    job.wake?.();
    this.deps.orchestrator.pump();
    this.deps.log.info("updates.cancelled", { jobId });
    this.emit();
  }

  private async drive(): Promise<void> {
    if (this.driving) return;
    this.driving = true;
    try {
      for (;;) {
        const job = this.job;
        const rowId = job?.queue[0];
        if (!job || rowId === undefined || job.cancelled) break;
        const planned = job.planned.get(rowId) as Planned;
        const idle = await this.waitForIdle(job, planned.program.connectionId);
        if (job.cancelled) break;
        job.queue.shift();
        if (!idle) {
          this.giveUp(rowId, planned);
          continue;
        }
        const fresh = await this.planAgain(planned);
        if (fresh) await this.runOne(job, rowId, fresh);
        else this.changed(rowId, planned);
      }
    } catch (error) {
      this.deps.log.error("updates.drive_failed", { message: String(error) });
      const job = this.job;
      for (const rowId of job?.queue ?? []) {
        this.state.set(rowId, { status: "failed", message: "The update could not start." });
        const planned = job?.planned.get(rowId);
        if (planned) this.gate.release(planned.program.connectionId);
      }
      if (job) job.queue = [];
      this.deps.orchestrator.pump();
    } finally {
      this.driving = false;
      const job = this.job;
      if (job && (job.cancelled || job.queue.length === 0) && job.current === null) {
        this.job = null;
        this.emit();
      } else if (job) void this.drive();
    }
  }

  /**
   * Resolves true once no run works on the program, or the job is cancelled. Resolves false
   * when runs are still working after `IDLE_WAIT_MS`: the caller cancels the row.
   */
  private waitForIdle(job: Job, connectionId: string): Promise<boolean> {
    return new Promise((resolve) => {
      let bots = -1;
      let unsubscribe: () => void = () => {};
      let timer: TimerId | null = null;
      const finish = (idle: boolean) => {
        unsubscribe();
        if (timer !== null) this.deps.clock.clearTimeout(timer);
        timer = null;
        job.wake = null;
        // From here on helpers wait too: the command starts in this same turn of the job.
        if (idle && !job.cancelled) this.gate.begin(connectionId);
        resolve(idle);
      };
      const check = () => {
        const now = this.workingBots([connectionId]).length;
        if (job.cancelled || now === 0) {
          finish(true);
          return;
        }
        if (now !== bots && bots !== -1) this.emit();
        bots = now;
      };
      unsubscribe = this.deps.hub.subscribe({
        event: (_seq, event) => {
          if (event.type === "run.updated") check();
        },
        live: () => {},
      });
      job.wake = check;
      check();
      // Still waiting: give the working bots a limited time.
      if (job.wake === check) {
        timer = this.deps.clock.setTimeout(
          () => finish(false),
          this.deps.idleWaitMs ?? IDLE_WAIT_MS,
        );
      }
    });
  }

  /** The bots never finished: this row is cancelled and new runs on its program go on. */
  private giveUp(rowId: string, planned: Planned): void {
    const { connectionId, label } = planned.program;
    const minutes = Math.round((this.deps.idleWaitMs ?? IDLE_WAIT_MS) / 60_000);
    this.state.set(rowId, {
      status: "cancelled",
      message: `Bots were still working on ${label} after ${minutes} minutes, so KivoBot did not update it. Try again when they finish.`,
    });
    this.gate.release(connectionId);
    this.deps.orchestrator.pump();
    this.deps.log.warn("updates.idle_wait_ended", { rowId });
    this.emit();
  }

  /**
   * Just before the command starts: reads the program again and plans again, with the same
   * checks as at the click. The user approved one command, so anything else does not run.
   * null: the program, its install method, or its file changed while the update waited.
   */
  private async planAgain(planned: Planned): Promise<Planned | null> {
    const program = this.deps.programs().find((p) => p.rowId === planned.program.rowId);
    if (!program || program.connectionId !== planned.program.connectionId) return null;
    const plan = this.plan(program, await this.enginePath());
    const argv = plan.runnable;
    if (!argv || refusal(argv, false)) return null;
    const same = argv.length === planned.argv.length && argv.every((w, i) => w === planned.argv[i]);
    if (!same || plan.method !== planned.method) return null;
    return { ...planned, program, argv };
  }

  /** The program is not what the user approved any more: nothing runs. */
  private changed(rowId: string, planned: Planned): void {
    this.state.set(rowId, {
      status: "failed",
      message: `${planned.program.label} changed on this Mac after you clicked Update, so KivoBot did not run the update. Check now, then try again.`,
    });
    this.gate.release(planned.program.connectionId);
    this.deps.orchestrator.pump();
    this.deps.log.warn("updates.changed_before_start", { rowId });
    this.emit();
  }

  private async runOne(job: Job, rowId: string, planned: Planned): Promise<void> {
    const { program } = planned;
    this.state.set(rowId, { status: "running", message: null });
    const log = UpdateLog.open(this.deps.dataDir, rowId, this.deps.clock.now());
    this.logs.set(rowId, log.path);
    const active = startUpdate({
      argv: planned.argv,
      method: planned.method,
      rowId,
      latestVersion: planned.latest,
      cwd: this.deps.home,
      env: updateEnv(this.deps.env(), await this.enginePath()),
      spawner: this.deps.spawner,
      clock: this.deps.clock,
      log,
      onLine: (line) => this.deps.hub.live({ type: "updates.output", jobId: job.id, rowId, line }),
      ...(this.deps.timeoutMs ? { timeoutMs: this.deps.timeoutMs } : {}),
      ...(this.deps.graceMs ? { graceMs: this.deps.graceMs } : {}),
    });
    job.current = { rowId, active };
    this.emit();
    const outcome = await active.done;
    this.deps.log.info("updates.ended", { rowId, status: outcome.status, code: outcome.code });
    if (outcome.status === "done") {
      // Idle sessions on the old program close; the next run starts the new one.
      for (const bot of this.deps.store.bots.list()) {
        if (bot.connectionId === program.connectionId)
          this.deps.orchestrator.instructionsChanged(bot.id);
      }
    }
    this.gate.release(program.connectionId);
    this.deps.orchestrator.pump();
    if (outcome.status === "done") {
      await this.deps.recheck(program.connectionId).catch((error) => {
        this.deps.log.warn("updates.recheck_failed", { rowId, message: String(error) });
      });
      const now = this.deps.programs().find((p) => p.rowId === rowId)?.version;
      const version = now ?? planned.latest;
      this.state.set(rowId, {
        status: "done",
        message: version ? `Updated to ${version}.` : "Updated.",
      });
    } else {
      this.state.set(rowId, { status: outcome.status, message: outcomeMessage(outcome) });
    }
    job.current = null;
    this.emit();
  }
}

function outcomeMessage(outcome: { status: string; code: number | null; lastLine: string | null }) {
  switch (outcome.status) {
    case "needs_admin":
      return "This program is in a folder that needs an administrator. Run this in Terminal:";
    case "timed_out":
      return "The update took more than 10 minutes, so KivoBot stopped it.";
    case "cancelled":
      return "Cancelled.";
    default: {
      const line = outcome.lastLine?.trim().slice(0, 200);
      if (line) return `The update failed: ${line}`;
      return outcome.code === null
        ? "The update failed."
        : `The update failed with exit code ${outcome.code}.`;
    }
  }
}

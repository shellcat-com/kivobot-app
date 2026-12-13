import type { Settings } from "@kivobot/contracts";
import type { EngineSession } from "@kivobot/engine-kit";
import { newId } from "../ids";
import type { Clock, CoreStore, Logger, TimerId } from "../ports";
import { INERT_PORTS, type SupervisorPorts } from "./ports";

// The supervisor (master plan 4.5): engine process records and leftovers, keep-awake, the
// memory-pressure reading, idle session timers, and the watchdog for one run.

/** 5 minutes with no engine event marks the bot Blocked (master plan 4.5). */
export const SILENCE_MS = 5 * 60_000;
/**
 * Memory pressure at or above this level holds queued runs (master plan 4.5). macOS reports
 * 1 (normal), 2 (warning), or 4 (critical). A busy 16 GB Mac sits at 2 for hours, so 2 would
 * hold every run; only critical holds.
 */
export const PRESSURE_HOLD_LEVEL = 4;

export interface SupervisorDeps {
  store: CoreStore;
  clock: Clock;
  log: Logger;
  settings: () => Settings;
  ports?: Partial<SupervisorPorts>;
  /** How long a pressure reading is reused. Default 2,000 ms. */
  pressureCacheMs?: number;
}

/** An engine session that can name its process group. The Claude adapter's sessions can. */
interface WithGroup {
  pgid(): number | null;
}

function groupOf(engine: EngineSession): number | null {
  const candidate = engine as Partial<WithGroup>;
  if (typeof candidate.pgid !== "function") return null;
  try {
    const pgid = candidate.pgid();
    return typeof pgid === "number" && Number.isInteger(pgid) && pgid > 1 ? pgid : null;
  } catch {
    return null;
  }
}

export class Supervisor {
  readonly ports: SupervisorPorts;
  /** When this daemon started. A leftover process started before it. */
  readonly startedAt: number;
  private readonly tracked = new Map<
    string,
    { recordId: string; pgid: number; startKey: string | null }
  >();
  private readonly idle = new Map<string, TimerId>();
  private holding = false;
  private pressure: { at: number; level: number | null } | null = null;

  constructor(private readonly deps: SupervisorDeps) {
    this.ports = { ...INERT_PORTS, ...(deps.ports ?? {}) };
    this.startedAt = deps.clock.now();
  }

  // ---- engine processes ----

  /** Records the engine's process group, when the session names one, so a restart can end it. */
  track(
    sessionId: string,
    engine: EngineSession,
    owner: { botId: string; connectionId: string },
  ): void {
    const pgid = groupOf(engine);
    if (pgid === null) return;
    const recordId = newId(this.deps.clock.now());
    const startKey = this.ports.inspector.startKey(pgid);
    this.deps.store.engineProcesses.insert({
      id: recordId,
      pid: pgid,
      startKey,
      botId: owner.botId,
      connectionId: owner.connectionId,
      sessionId,
      startedAt: new Date(this.deps.clock.now()).toISOString(),
    });
    this.tracked.set(sessionId, { recordId, pgid, startKey });
  }

  /** The session ended normally: its record goes. */
  untrack(sessionId: string): void {
    const entry = this.tracked.get(sessionId);
    if (!entry) return;
    this.tracked.delete(sessionId);
    this.deps.store.engineProcesses.delete(entry.recordId);
  }

  /** Kills the session's process group by its stored id, for a stop that ran out of time. */
  killTracked(sessionId: string): void {
    const entry = this.tracked.get(sessionId);
    if (!entry) return;
    if (entry.startKey === null) {
      // Without a start time the group cannot be told apart from a stranger's. Leave it to dispose.
      this.deps.log.warn("supervisor.kill_skipped", { pgid: entry.pgid });
      return;
    }
    this.deps.log.warn("supervisor.kill_group", { pgid: entry.pgid });
    this.ports.inspector.killGroup(entry.pgid, entry.startKey);
  }

  /**
   * At startup: ends the engine process groups a previous daemon left behind, and clears
   * their records. A group is ended only when it is still the one that was recorded:
   * - its leader is alive and has the recorded start time, or
   * - its leader has exited and every member started between the recorded start time and
   *   this daemon's start. A pid that leads a live group cannot be given to a new process,
   *   so such a group is still the recorded one.
   * Returns how many groups were ended.
   */
  killLeftovers(): number {
    const { inspector } = this.ports;
    let killed = 0;
    for (const record of this.deps.store.engineProcesses.list()) {
      if (this.isTracked(record.id)) continue;
      this.deps.store.engineProcesses.delete(record.id);
      if (record.startKey === null) continue;
      const current = inspector.startKey(record.pid);
      let ours = false;
      if (current !== null) {
        ours = current === record.startKey;
      } else {
        const recorded = inspector.startTime(record.startKey);
        const members = inspector.groupMembers(record.pid);
        ours =
          recorded !== null &&
          members.length > 0 &&
          members.every(
            (m) =>
              m.startedAt !== null &&
              m.startedAt >= recorded - 1_000 &&
              m.startedAt <= this.startedAt + 1_000,
          );
      }
      if (!ours) continue;
      inspector.killGroup(record.pid, record.startKey);
      killed++;
      this.deps.log.warn("supervisor.leftover_killed", {
        pgid: record.pid,
        botId: record.botId,
      });
    }
    return killed;
  }

  private isTracked(recordId: string): boolean {
    for (const entry of this.tracked.values()) if (entry.recordId === recordId) return true;
    return false;
  }

  // ---- keep-awake ----

  /** Holds `caffeinate -i` while any run is active and the setting is on (master plan 4.5). */
  syncKeepAwake(activeRuns: number): void {
    const want = activeRuns > 0 && this.deps.settings().keepAwake;
    if (want === this.holding) return;
    this.holding = want;
    if (want) this.ports.keepAwake.hold();
    else this.ports.keepAwake.release();
  }

  isKeepingAwake(): boolean {
    return this.holding;
  }

  // ---- memory pressure ----

  pressureLevel(): number | null {
    const now = this.deps.clock.now();
    const cache = this.deps.pressureCacheMs ?? 2_000;
    if (this.pressure && now - this.pressure.at < cache) return this.pressure.level;
    const level = this.ports.pressure.level();
    this.pressure = { at: now, level };
    return level;
  }

  /** Forgets the cached reading, so the next check reads it again. */
  refreshPressure(): void {
    this.pressure = null;
  }

  pressureHigh(): boolean {
    const level = this.pressureLevel();
    return level !== null && level >= PRESSURE_HOLD_LEVEL;
  }

  // ---- idle sessions ----

  /** Calls `fn` after the idle setting (master plan 6.1), unless cancelled first. */
  scheduleIdle(key: string, fn: () => void): void {
    this.cancelIdle(key);
    const ms = this.deps.settings().idleEngineSeconds * 1_000;
    this.idle.set(
      key,
      this.deps.clock.setTimeout(() => {
        this.idle.delete(key);
        fn();
      }, ms),
    );
  }

  cancelIdle(key: string): void {
    const timer = this.idle.get(key);
    if (timer === undefined) return;
    this.deps.clock.clearTimeout(timer);
    this.idle.delete(key);
  }

  // ---- shutdown ----

  shutdown(): void {
    for (const key of [...this.idle.keys()]) this.cancelIdle(key);
    if (this.holding) {
      this.holding = false;
      this.ports.keepAwake.release();
    }
  }
}

export interface RunWatchOptions {
  clock: Clock;
  /** No event for this long marks the run blocked. */
  silenceMs: number;
  /** The run fails after this much working time. Time spent waiting does not count. */
  timeoutMs: number;
  onBlocked(blocked: boolean): void;
  onTimeout(): void;
}

/**
 * The watchdog for one run (master plan 4.5). It counts only time the run spends working:
 * while the run waits for the user, a helper, or another bot, both clocks stop.
 */
export class RunWatch {
  private silenceTimer: TimerId | null = null;
  private timeoutTimer: TimerId | null = null;
  private usedMs = 0;
  private since: number | null = null;
  private blocked = false;
  private stopped = false;

  constructor(private readonly options: RunWatchOptions) {}

  /** Starts or resumes both clocks. */
  resume(): void {
    if (this.stopped || this.since !== null) return;
    const { clock } = this.options;
    this.since = clock.now();
    this.armSilence();
    const left = Math.max(0, this.options.timeoutMs - this.usedMs);
    this.timeoutTimer = clock.setTimeout(() => {
      this.timeoutTimer = null;
      if (!this.stopped) this.options.onTimeout();
    }, left);
  }

  /** Stops both clocks while the run waits. */
  pause(): void {
    if (this.since === null) return;
    const { clock } = this.options;
    this.usedMs += clock.now() - this.since;
    this.since = null;
    this.clear();
    this.setBlocked(false);
  }

  /** An engine event arrived. */
  event(): void {
    if (this.stopped || this.since === null) return;
    this.setBlocked(false);
    this.armSilence();
  }

  stop(): void {
    this.stopped = true;
    this.since = null;
    this.clear();
  }

  isBlocked(): boolean {
    return this.blocked;
  }

  private armSilence(): void {
    const { clock } = this.options;
    if (this.silenceTimer !== null) clock.clearTimeout(this.silenceTimer);
    this.silenceTimer = clock.setTimeout(() => {
      this.silenceTimer = null;
      if (!this.stopped) this.setBlocked(true);
    }, this.options.silenceMs);
  }

  private setBlocked(blocked: boolean): void {
    if (this.blocked === blocked) return;
    this.blocked = blocked;
    this.options.onBlocked(blocked);
  }

  private clear(): void {
    const { clock } = this.options;
    if (this.silenceTimer !== null) clock.clearTimeout(this.silenceTimer);
    if (this.timeoutTimer !== null) clock.clearTimeout(this.timeoutTimer);
    this.silenceTimer = null;
    this.timeoutTimer = null;
  }
}

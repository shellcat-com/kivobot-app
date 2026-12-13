import type { Routine, RoutineRun, RoutineRunStatus, RunStatus } from "@kivobot/contracts";
import { CoreError, notFound } from "../errors";
import type { EventHub } from "../events";
import { newId } from "../ids";
import type { Clock, CoreStore, Logger, RoutineRecord, TimerId } from "../ports";
import { silentLogger } from "../ports";
import { makeNote } from "../runs/items";
import { ACTIVE_STATUSES, ENDED_STATUSES } from "../runs/transitions";
import { countBetween, formatIn, MAX_COUNTED, MIN_INTERVAL_MS, nextOccurrence } from "./schedule";

// The scheduler of master plan 4.10 and ADR 0011: one timer for the next due routine, plus a
// check every 30 seconds that covers sleep and clock changes.
//
// How it never runs a routine twice: a firing is claimed first. In one transaction the
// routine's `nextRunAt` moves to its next time and the `routine_runs` row is stored. Only then
// is the run queued. A second check, a wake, or a restart finds `nextRunAt` already moved on.
// If the daemon dies between the claim and the queueing, the row stays as a firing with no run,
// and the next start marks it failed. Nothing runs twice, and nothing starts by surprise.
//
// A next time is always later than the routine's last firing, so a clock that is set back
// cannot bring the same time round again.

/** The regular check. */
export const CHECK_MS = 30_000;
/** A gap between two checks longer than this means the Mac slept, or the daemon was stopped. */
export const WAKE_GAP_MS = 90_000;
/** `routine_runs` rows kept for each routine. */
export const HISTORY_KEEP = 10;
/** The longest delay `setTimeout` takes. */
const MAX_DELAY_MS = 2_147_483_647;
/** The wait before a routine that is due, and was not moved on, is looked at again. */
export const RETRY_MS = 1_000;

/**
 * Queues the run for a routine. The daemon passes `orchestrator.startRun` with trigger
 * `routine`. `{ skipped }` says why this firing starts nothing (M2, T43: a workflow whose last
 * run still waits); the firing is recorded as skipped with that note.
 */
export type EnqueueRun = (input: {
  botId: string;
  routineId: string;
  /** The routine's instruction: the text the run sends to the engine. */
  request: string;
}) => { id: string } | { skipped: string };

export type SchedulerStore = Pick<
  CoreStore,
  "routines" | "routineRuns" | "bots" | "runs" | "items"
>;

export interface SchedulerDeps {
  clock: Clock;
  store: SchedulerStore;
  hub: Pick<EventHub, "commit" | "subscribe">;
  enqueueRun: EnqueueRun;
  /** True while Pause all is on (master plan 4.5). */
  paused: () => boolean;
  /** The time for a new item of the bot's chat, never earlier than its newest item. */
  itemTime: (botId: string) => number;
  log?: Logger;
}

type Launch =
  | { kind: "run"; routine: RoutineRecord; routineRun: RoutineRun }
  | { kind: "skipped"; routine: RoutineRecord; routineRun: RoutineRun }
  | null;

/** What the routine looks like to the app: the record without its store-only fields. */
export function toRoutine(record: RoutineRecord): Routine {
  const { createdAt: _c, updatedAt: _u, ...routine } = record;
  return routine;
}

const iso = (ms: number): string => new Date(ms).toISOString();
const FINAL: readonly RoutineRunStatus[] = [...ENDED_STATUSES, "skipped"];
const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/**
 * The moment a routine's next time is counted from: now, or its last firing when that is
 * later. A clock set back after a firing would otherwise give the same time again.
 */
function countFrom(routine: Pick<RoutineRecord, "lastRunAt">, now: number): number {
  const last = routine.lastRunAt === null ? Number.NaN : Date.parse(routine.lastRunAt);
  return Number.isNaN(last) ? now : Math.max(now, last);
}

export class Scheduler {
  private readonly log: Logger;
  private running = false;
  private lastCheck: number | null = null;
  private checkTimer: TimerId | null = null;
  private dueTimer: TimerId | null = null;
  private unsubscribe: (() => void) | null = null;
  private checking = false;

  constructor(private readonly deps: SchedulerDeps) {
    this.log = deps.log ?? silentLogger;
  }

  // ---- the public interface ----

  /**
   * Starts the timers. Call it after the runtime's recovery. A start counts as a wake: every
   * routine whose time passed while the daemon was down follows its missed policy.
   */
  start(): void {
    if (this.running) return;
    this.running = true;
    this.unsubscribe = this.deps.hub.subscribe({
      event: (_seq, event) => {
        if (event.type !== "run.updated" || event.run.trigger !== "routine") return;
        const runId = event.run.id;
        // Not inside the listener: a commit here would reach listeners out of order.
        queueMicrotask(() => {
          if (this.running) this.syncRun(runId);
        });
      },
    });
    this.reconcile();
    this.lastCheck = null;
    this.check(true);
  }

  stop(): void {
    this.running = false;
    this.clearTimers();
    this.unsubscribe?.();
    this.unsubscribe = null;
  }

  /**
   * A routine was created, edited, enabled, or disabled. A disabled routine has no next time and
   * no timer. Any other routine gets its next time from its schedule, unless its time is already
   * due, which the next check handles.
   */
  reschedule(routineId: string): void {
    const routine = this.deps.store.routines.get(routineId);
    if (routine) {
      const now = this.deps.clock.now();
      const due = routine.nextRunAt !== null && Date.parse(routine.nextRunAt) <= now;
      const wanted = routine.enabled
        ? nextOccurrence(routine.schedule, countFrom(routine, now))
        : null;
      if (routine.enabled ? !due : routine.nextRunAt !== null) this.setNext(routine, wanted);
    }
    if (this.running) this.arm();
  }

  /** The Mac woke up, or the clock moved. The check treats what it finds as missed. */
  handleWake(): void {
    if (this.running) this.check(true);
  }

  /**
   * Runs a routine now, outside its schedule. Its next scheduled time stays. Refused while a
   * run of this routine is still queued or active.
   */
  runNow(routineId: string, why = "Started with Run now."): RoutineRun {
    const routine = this.deps.store.routines.get(routineId);
    if (!routine) throw notFound("That routine");
    if (this.activeRunOf((r) => r.triggerRef === routine.id)) {
      throw new CoreError("conflict", `"${routine.name}" is still running. Wait for it to finish.`);
    }
    const launched = this.launch(routine, this.deps.clock.now(), { advance: false, note: why });
    if (launched?.routineRun.status === "failed") {
      throw new CoreError("internal", launched.routineRun.note ?? "The run could not be queued.");
    }
    if (!launched) throw notFound("That routine");
    // A launcher said no (T43): Run now says why, as the note in the chat does.
    if (launched.routineRun.status === "skipped") {
      throw new CoreError("conflict", launched.routineRun.note ?? "It did not run.");
    }
    return launched.routineRun;
  }

  /** The last ten firings of a routine, newest first. */
  history(routineId: string): RoutineRun[] {
    return this.deps.store.routineRuns.list(routineId, HISTORY_KEEP);
  }

  // ---- the check ----

  private onTimer = (): void => {
    if (this.running) this.check(false);
  };

  private check(wake: boolean): void {
    if (this.checking) return;
    this.checking = true;
    try {
      const { clock, store } = this.deps;
      const now = clock.now();
      const gap = this.lastCheck === null ? Number.POSITIVE_INFINITY : now - this.lastCheck;
      const missed = wake || gap > WAKE_GAP_MS;
      this.lastCheck = now;
      for (const routine of store.routines.listAll()) {
        try {
          this.examine(routine, now, missed);
        } catch (error) {
          const message = messageOf(error);
          this.log.error("scheduler.routine_failed", { routineId: routine.id, message });
          this.recordFailure(routine, now, message);
        }
      }
    } finally {
      this.checking = false;
    }
    this.arm();
  }

  private examine(routine: RoutineRecord, now: number, missed: boolean): void {
    if (!routine.enabled) {
      if (routine.nextRunAt !== null) this.setNext(routine, null);
      return;
    }
    if (routine.nextRunAt === null) {
      this.setNext(routine, nextOccurrence(routine.schedule, countFrom(routine, now)));
      return;
    }
    const dueAt = Date.parse(routine.nextRunAt);
    if (dueAt <= now) {
      if (missed) this.catchUp(routine, now, dueAt);
      else this.attempt(routine, now, { note: null });
      return;
    }
    // The clock moved back, or the zone changed: a time later than the schedule's next one
    // would leave the routine idle for too long. The next one is counted from the last firing,
    // so a time that already fired is never set again.
    if (routine.schedule.kind === "cron") {
      const expected = nextOccurrence(routine.schedule, countFrom(routine, now));
      if (expected !== null && dueAt > expected) this.setNext(routine, expected);
    }
  }

  /** Some times passed while nobody was looking. Master plan 4.10: the missed policy decides. */
  private catchUp(routine: RoutineRecord, now: number, dueAt: number): void {
    const count = Math.max(1, countBetween(routine.schedule, dueAt - 1, now));
    const counted = count >= MAX_COUNTED ? `more than ${MAX_COUNTED - 1}` : String(count);
    const first = formatIn(dueAt, routine.schedule.tz);
    const what = `${counted} run${count === 1 ? " was" : "s were"} missed while KivoBot was off or asleep, the first due ${first}`;
    if (routine.missedPolicy === "run_once") {
      this.attempt(routine, now, { note: `${what}. Ran once to catch up.`, noteOnSkip: what });
    } else {
      this.skip(routine, now, `${what}. Skipped.`, true);
    }
  }

  /** A firing is due: run it unless something says to skip it. */
  private attempt(
    routine: RoutineRecord,
    now: number,
    options: { note: string | null; noteOnSkip?: string },
  ): void {
    const reason = this.blocker(routine);
    if (reason) {
      const text = options.noteOnSkip ? `${options.noteOnSkip}. Not run: ${reason}` : reason;
      this.skip(routine, now, text, true);
      return;
    }
    this.launch(routine, now, { advance: true, note: options.note });
  }

  /** Why a due firing does not start, or null. */
  private blocker(routine: RoutineRecord): string | null {
    const { store, paused } = this.deps;
    if (paused()) return "Pause all is on.";
    const bot = store.bots.get(routine.botId);
    if (!bot) return "The bot is gone.";
    if (bot.paused) return `${bot.name} is paused.`;
    // Only this routine's own run counts (master plan 17). Another routine of the same bot
    // does not: both run, one after the other, through the bot's queue.
    if (this.activeRunOf((r) => r.triggerRef === routine.id)) {
      return "Its earlier run has not finished.";
    }
    if (this.tooSoon(routine)) return "It last fired less than 5 minutes ago.";
    return null;
  }

  /**
   * The 5-minute minimum, checked again when a routine fires. On the day the clocks go back an
   * hour repeats, so two times an hour apart on the clock can be minutes apart in fact, and
   * the check at save time does not look that far ahead. The times compared are the
   * schedule's own, so a timer that runs a little late never makes a 5-minute schedule skip.
   */
  private tooSoon(routine: RoutineRecord): boolean {
    if (routine.nextRunAt === null || routine.lastRunAt === null) return false;
    const dueAt = Date.parse(routine.nextRunAt);
    const earliest = dueAt - MIN_INTERVAL_MS;
    if (Date.parse(routine.lastRunAt) <= earliest) return false;
    return countBetween(routine.schedule, earliest, dueAt - 1) > 0;
  }

  /** A queued or active routine run that matches, or null. */
  private activeRunOf(match: (run: { botId: string; triggerRef: string | null }) => boolean) {
    return (
      this.deps.store.runs
        .listByStatus(["queued", ...ACTIVE_STATUSES])
        .find((r) => r.trigger === "routine" && match(r)) ?? null
    );
  }

  // ---- firing and recording ----

  /** Claims the firing, queues the run, and links the two. */
  private launch(
    routine: RoutineRecord,
    now: number,
    options: { advance: boolean; note: string | null },
  ): Launch {
    const { hub, store, enqueueRun } = this.deps;
    const claimed = hub.commit((emit) => {
      const fresh = store.routines.get(routine.id);
      // Another check or a delete got here first.
      if (!fresh || (options.advance && fresh.nextRunAt !== routine.nextRunAt)) return null;
      const routineRun = this.saveRun({
        id: newId(now),
        routineId: routine.id,
        runId: null,
        status: "queued",
        firedAt: iso(now),
        endedAt: null,
        note: options.note,
      });
      const next: RoutineRecord = {
        ...fresh,
        ...(options.advance ? this.advanced(fresh, now) : {}),
        lastRunAt: iso(now),
        lastRunStatus: "queued",
        updatedAt: iso(now),
      };
      store.routines.update(next);
      emit({ type: "routine.updated", routine: toRoutine(next) });
      return { routine: next, routineRun };
    });
    if (!claimed) return null;

    let runId: string;
    try {
      const queued = enqueueRun({
        botId: routine.botId,
        routineId: routine.id,
        request: routine.instruction,
      });
      if ("skipped" in queued) {
        const skipped = this.finishRun(claimed.routine, claimed.routineRun, {
          status: "skipped",
          endedAt: iso(now),
          note: queued.skipped,
        });
        this.chatNote(routine, `Routine "${routine.name}" did not run. ${queued.skipped}`);
        return { kind: "skipped", routine: claimed.routine, routineRun: skipped };
      }
      runId = queued.id;
    } catch (error) {
      const message = messageOf(error);
      this.log.warn("scheduler.enqueue_failed", { routineId: routine.id, message });
      const failed = this.finishRun(claimed.routine, claimed.routineRun, {
        status: "failed",
        endedAt: iso(now),
        note: `The run could not be queued: ${message}`,
      });
      return { kind: "run", routine: claimed.routine, routineRun: failed };
    }

    const linked: RoutineRun = { ...claimed.routineRun, runId };
    hub.commit((emit) => {
      store.routineRuns.update(linked);
      const note = makeNote(
        "routine_run",
        `Routine "${routine.name}" started.${options.note ? ` ${options.note}` : ""}`,
        { botId: routine.botId, runId, sessionId: null },
        this.deps.itemTime(routine.botId),
        routine.id,
      );
      store.items.insert(note);
      emit({ type: "item.added", item: note });
    });
    this.syncRun(runId);
    return { kind: "run", routine: claimed.routine, routineRun: linked };
  }

  /** A `routine_run` note in the routine's bot's chat, when the bot still exists. */
  private chatNote(routine: RoutineRecord, text: string): void {
    const { hub, store } = this.deps;
    hub.commit((emit) => {
      if (!store.bots.get(routine.botId)) return;
      const note = makeNote(
        "routine_run",
        text,
        { botId: routine.botId, runId: null, sessionId: null },
        this.deps.itemTime(routine.botId),
        routine.id,
      );
      store.items.insert(note);
      emit({ type: "item.added", item: note });
    });
  }

  /** Records a firing that did not start a run, and moves the routine on. */
  private skip(routine: RoutineRecord, now: number, text: string, advance: boolean): Launch {
    const { hub, store } = this.deps;
    return hub.commit((emit) => {
      const fresh = store.routines.get(routine.id);
      if (!fresh || (advance && fresh.nextRunAt !== routine.nextRunAt)) return null;
      const routineRun = this.saveRun({
        id: newId(now),
        routineId: routine.id,
        runId: null,
        status: "skipped",
        firedAt: iso(now),
        endedAt: iso(now),
        note: text,
      });
      const next: RoutineRecord = {
        ...fresh,
        ...(advance ? this.advanced(fresh, now) : {}),
        lastRunAt: iso(now),
        lastRunStatus: "skipped",
        updatedAt: iso(now),
      };
      store.routines.update(next);
      emit({ type: "routine.updated", routine: toRoutine(next) });
      if (store.bots.get(routine.botId)) {
        const note = makeNote(
          "routine_run",
          `Routine "${routine.name}" did not run. ${text}`,
          { botId: routine.botId, runId: null, sessionId: null },
          this.deps.itemTime(routine.botId),
          routine.id,
        );
        store.items.insert(note);
        emit({ type: "item.added", item: note });
      }
      return { kind: "skipped" as const, routine: next, routineRun };
    });
  }

  /**
   * A due routine threw while it was looked at. The failure is stored as a firing, and the
   * routine moves on to its next time, or to none when that cannot be worked out either: the
   * regular check then tries to set one. Nothing fires twice, and nothing is stored twice.
   */
  private recordFailure(routine: RoutineRecord, now: number, message: string): void {
    // A routine that is not due did not fire: the log line is enough.
    if (routine.nextRunAt === null || Date.parse(routine.nextRunAt) > now) return;
    const text = `The routine could not be started: ${oneLine(message)}`;
    try {
      this.deps.hub.commit((emit) => {
        const { store } = this.deps;
        const fresh = store.routines.get(routine.id);
        if (!fresh || fresh.nextRunAt !== routine.nextRunAt) return;
        const bot = store.bots.get(fresh.botId);
        let moved: Partial<RoutineRecord>;
        try {
          moved = this.advanced(fresh, now);
        } catch {
          moved = { nextRunAt: null };
        }
        this.saveRun({
          id: newId(now),
          routineId: fresh.id,
          runId: null,
          status: "failed",
          firedAt: iso(now),
          endedAt: iso(now),
          note: text,
        });
        const next: RoutineRecord = {
          ...fresh,
          ...moved,
          lastRunAt: iso(now),
          lastRunStatus: "failed",
          updatedAt: iso(now),
        };
        store.routines.update(next);
        emit({ type: "routine.updated", routine: toRoutine(next) });
        if (bot) {
          const note = makeNote(
            "routine_run",
            `Routine "${fresh.name}" did not run. ${text}`,
            { botId: fresh.botId, runId: null, sessionId: null },
            this.deps.itemTime(fresh.botId),
            fresh.id,
          );
          store.items.insert(note);
          emit({ type: "item.added", item: note });
        }
      });
    } catch (error) {
      this.log.error("scheduler.failure_not_recorded", {
        routineId: routine.id,
        message: messageOf(error),
      });
    }
  }

  /** The routine's fields after a firing: its next time, or off for a one-time schedule. */
  private advanced(routine: RoutineRecord, now: number): Partial<RoutineRecord> {
    if (routine.schedule.kind === "once") return { enabled: false, nextRunAt: null };
    const next = nextOccurrence(routine.schedule, countFrom(routine, now));
    return { nextRunAt: next === null ? null : iso(next) };
  }

  /**
   * Stores a new firing. A routine keeps ten, and there is no delete port, so the slot of the
   * oldest firing that has ended is reused. A run that is still queued or waiting keeps its row.
   */
  private saveRun(routineRun: RoutineRun): RoutineRun {
    const { routineRuns } = this.deps.store;
    const kept = routineRuns.list(routineRun.routineId, HISTORY_KEEP * 2);
    const oldest =
      kept.length >= HISTORY_KEEP ? kept.findLast((row) => FINAL.includes(row.status)) : undefined;
    if (oldest) {
      const reused = { ...routineRun, id: oldest.id };
      routineRuns.update(reused);
      return reused;
    }
    routineRuns.insert(routineRun);
    return routineRun;
  }

  private finishRun(
    routine: RoutineRecord,
    routineRun: RoutineRun,
    change: Pick<RoutineRun, "status" | "endedAt" | "note">,
  ): RoutineRun {
    const { hub, store } = this.deps;
    const done: RoutineRun = { ...routineRun, ...change };
    hub.commit((emit) => {
      store.routineRuns.update(done);
      const fresh = store.routines.get(routine.id);
      if (fresh && fresh.lastRunAt === done.firedAt && fresh.lastRunStatus !== done.status) {
        const next = { ...fresh, lastRunStatus: done.status };
        store.routines.update(next);
        emit({ type: "routine.updated", routine: toRoutine(next) });
      }
    });
    return done;
  }

  // ---- following the runs ----

  /** Copies a routine run's status onto its `routine_runs` row and the routine. */
  private syncRun(runId: string): void {
    const { store } = this.deps;
    const run = store.runs.get(runId);
    if (run?.trigger !== "routine" || !run.triggerRef) return;
    const routine = store.routines.get(run.triggerRef);
    if (!routine) return;
    const row = store.routineRuns.list(routine.id, HISTORY_KEEP).find((r) => r.runId === runId);
    if (row) this.follow(routine, row, run.status, run.endedAt, run.error?.message ?? null);
  }

  private follow(
    routine: RoutineRecord,
    row: RoutineRun,
    status: RunStatus,
    endedAt: string | null,
    error: string | null,
  ): void {
    const note = status === "failed" && error ? oneLine(error) : row.note;
    if (row.status === status && row.endedAt === endedAt && row.note === note) return;
    this.finishRun(routine, row, { status, endedAt, note });
  }

  /**
   * After a restart: a routine run the restart ended is now `interrupted` in the runs table but
   * still shows as running here, and a firing the daemon claimed but never queued has no run.
   */
  private reconcile(): void {
    const { store } = this.deps;
    for (const routine of store.routines.listAll()) {
      for (const row of store.routineRuns.list(routine.id, HISTORY_KEEP)) {
        if (FINAL.includes(row.status)) continue;
        const run = row.runId ? store.runs.get(row.runId) : null;
        if (run) {
          this.follow(routine, row, run.status, run.endedAt, run.error?.message ?? null);
        } else {
          this.follow(
            routine,
            row,
            "failed",
            iso(this.deps.clock.now()),
            "KivoBot stopped before this run was queued.",
          );
        }
      }
    }
  }

  // ---- the next time and the timers ----

  private setNext(routine: RoutineRecord, next: number | null): void {
    const at = next === null ? null : iso(next);
    if (routine.nextRunAt === at) return;
    this.deps.hub.commit((emit) => {
      const fresh = this.deps.store.routines.get(routine.id);
      if (!fresh) return;
      const updated = { ...fresh, nextRunAt: at, updatedAt: iso(this.deps.clock.now()) };
      this.deps.store.routines.update(updated);
      emit({ type: "routine.updated", routine: toRoutine(updated) });
    });
  }

  private clearTimers(): void {
    const { clock } = this.deps;
    if (this.checkTimer !== null) clock.clearTimeout(this.checkTimer);
    if (this.dueTimer !== null) clock.clearTimeout(this.dueTimer);
    this.checkTimer = null;
    this.dueTimer = null;
  }

  /** One timer for the check and one for the next due routine. */
  private arm(): void {
    this.clearTimers();
    if (!this.running) return;
    const { clock, store } = this.deps;
    this.checkTimer = clock.setTimeout(this.onTimer, CHECK_MS);
    let soonest: number | null = null;
    for (const routine of store.routines.listAll()) {
      if (!routine.enabled || routine.nextRunAt === null) continue;
      const at = Date.parse(routine.nextRunAt);
      if (soonest === null || at < soonest) soonest = at;
    }
    if (soonest !== null) {
      // A time at or before now was not moved on by the check that just ran, such as when the
      // routine throws. A timer of 0 ms would run that check again and again without a pause.
      const wait = soonest - clock.now();
      const delay = wait <= 0 ? RETRY_MS : Math.min(wait, MAX_DELAY_MS);
      this.dueTimer = clock.setTimeout(this.onTimer, delay);
    }
  }
}

function oneLine(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 280 ? `${flat.slice(0, 279)}…` : flat;
}

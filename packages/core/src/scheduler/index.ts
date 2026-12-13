// @kivobot/core/scheduler: routines (master plan 4.10). The scheduler fires them, the service
// creates and edits them, and `routinesOf(runtime)` wires both to a runtime.
//
// The daemon does two things with it: `routinesOf(runtime).start()` after `runtime.start()`,
// and `.stop()` when it shuts down. The RPC handlers and the `routine_*` tools reach the same
// service through `routinesOf`, so they share one scheduler.

import type { Runtime } from "../runtime";
import { type EnqueueRun, Scheduler } from "./scheduler";
import { RoutineService } from "./service";

export {
  countBetween,
  formatIn,
  isValidTimeZone,
  MAX_COUNTED,
  MIN_INTERVAL_MS,
  nextOccurrence,
  normalizeSchedule,
  ScheduleError,
  scheduleText,
  validateSchedule,
} from "./schedule";
export {
  CHECK_MS,
  type EnqueueRun,
  HISTORY_KEEP,
  Scheduler,
  type SchedulerDeps,
  type SchedulerStore,
  toRoutine,
  WAKE_GAP_MS,
} from "./scheduler";
export {
  type NewRoutine,
  type RoutinePatch,
  RoutineService,
  type RoutineServiceDeps,
} from "./service";

/**
 * Starts a routine's firing in place of the usual bot run (M2, T43: a routine that starts a
 * workflow). Returns the run the scheduler follows, or null to leave the routine to the next
 * launcher and in the end to the bot. A throw records the firing as failed.
 */
export type RoutineLauncher = (input: Parameters<EnqueueRun>[0]) => ReturnType<EnqueueRun> | null;

export interface Routines {
  scheduler: Scheduler;
  service: RoutineService;
  /** Adds a launcher. Returns a function that removes it. */
  addLauncher(launcher: RoutineLauncher): () => void;
  /** Starts the timers. A start counts as a wake: missed routines follow their policy. */
  start(): void;
  /** Stops the timers and the context line. */
  stop(): void;
}

const made = new WeakMap<Runtime, Routines>();

/** The scheduler and the service of a runtime. The same pair every time. */
export function routinesOf(runtime: Runtime): Routines {
  const existing = made.get(runtime);
  if (existing) return existing;
  const { store, hub, clock, orchestrator, log } = runtime;
  const launchers: RoutineLauncher[] = [];
  const scheduler = new Scheduler({
    clock,
    store,
    hub,
    enqueueRun: (input) => {
      for (const launcher of launchers) {
        const launched = launcher(input);
        if (launched) return launched;
      }
      const { botId, routineId, request } = input;
      return orchestrator.startRun({ botId, trigger: "routine", request, triggerRef: routineId });
    },
    paused: () => runtime.settings().paused,
    itemTime: (botId) => orchestrator.itemTime(botId),
    log,
  });
  const service = new RoutineService({
    store,
    hub,
    clock,
    scheduler,
    settings: () => runtime.settings(),
    itemTime: (botId) => orchestrator.itemTime(botId),
  });
  // A routine run is told which routine started it, and why a missed one ran.
  const removeProvider = orchestrator.addContextProvider((run) => {
    if (run.trigger !== "routine" || !run.triggerRef) return null;
    const routine = store.routines.get(run.triggerRef);
    if (!routine) return null;
    const row = store.routineRuns.list(routine.id, 10).find((r) => r.runId === run.id);
    const lines = [`Your routine "${routine.name}" (${routine.scheduleText}) started this run.`];
    if (row?.note) lines.push(row.note);
    return { lines };
  });
  const routines: Routines = {
    scheduler,
    service,
    addLauncher(launcher) {
      launchers.push(launcher);
      return () => {
        const index = launchers.indexOf(launcher);
        if (index >= 0) launchers.splice(index, 1);
      };
    },
    start: () => scheduler.start(),
    stop() {
      scheduler.stop();
      removeProvider();
      made.delete(runtime);
    },
  };
  made.set(runtime, routines);
  return routines;
}

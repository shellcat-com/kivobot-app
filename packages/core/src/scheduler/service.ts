import type {
  MissedPolicy,
  Routine,
  RoutineRun,
  RoutineSchedule,
  Settings,
} from "@kivobot/contracts";
import { CoreError, notFound } from "../errors";
import type { EventHub } from "../events";
import { newId } from "../ids";
import type { Clock, CoreStore, RoutineRecord } from "../ports";
import { makeNote } from "../runs/items";
import { nextOccurrence, normalizeSchedule, scheduleText, validateSchedule } from "./schedule";
import { type Scheduler, toRoutine } from "./scheduler";

// Routines as the rest of the app uses them (master plan 4.10): create, edit, delete, run now,
// and history. The RPC handlers and the `routine_*` tools both call this, so both follow the
// same checks. The scheduler fires them.

export interface NewRoutine {
  name: string;
  instruction: string;
  schedule: RoutineSchedule;
  missedPolicy?: MissedPolicy;
  enabled?: boolean;
}

export type RoutinePatch = Partial<NewRoutine>;

export interface RoutineServiceDeps {
  store: CoreStore;
  hub: EventHub;
  clock: Clock;
  scheduler: Scheduler;
  settings: () => Settings;
  itemTime: (botId: string) => number;
}

const iso = (ms: number): string => new Date(ms).toISOString();

export class RoutineService {
  constructor(private readonly deps: RoutineServiceDeps) {}

  list(botId: string): Routine[] {
    if (!this.deps.store.bots.get(botId)) throw notFound("That bot");
    return this.deps.store.routines.list(botId).map(toRoutine);
  }

  get(id: string): Routine {
    return toRoutine(this.record(id));
  }

  /** A routine of this bot by id, or by name in any case. */
  find(botId: string, idOrName: string): Routine | null {
    const wanted = idOrName.trim().toLowerCase();
    if (wanted === "") return null;
    const found = this.deps.store.routines
      .list(botId)
      .find((r) => r.id.toLowerCase() === wanted || r.name.toLowerCase() === wanted);
    return found ? toRoutine(found) : null;
  }

  /** The user's time zone, for a schedule that names none. */
  defaultTimeZone(): string {
    return this.deps.settings().timeZone;
  }

  /** Checks a name and an instruction. Throws what the caller can act on. */
  private checkFields(botId: string, name: string, instruction: string, ignoreId?: string): string {
    const trimmed = name.trim();
    if (trimmed === "") throw new CoreError("invalid", "A routine needs a name.");
    if (instruction.trim() === "")
      throw new CoreError("invalid", "A routine needs an instruction.");
    const clash = this.deps.store.routines
      .list(botId)
      .find((r) => r.id !== ignoreId && r.name.toLowerCase() === trimmed.toLowerCase());
    if (clash) {
      throw new CoreError(
        "conflict",
        `There is already a routine called "${clash.name}". Use another name, or change that one.`,
      );
    }
    return trimmed;
  }

  /** Checks a new routine without saving it. Throws the same errors `create` would. */
  check(botId: string, input: NewRoutine): NewRoutine {
    if (!this.deps.store.bots.get(botId)) throw notFound("That bot");
    const name = this.checkFields(botId, input.name, input.instruction);
    const schedule = normalizeSchedule(input.schedule);
    validateSchedule(schedule, this.deps.clock.now());
    return { ...input, name, schedule };
  }

  create(botId: string, input: NewRoutine): Routine {
    const { store, hub, clock, scheduler } = this.deps;
    const checked = this.check(botId, input);
    const enabled = input.enabled ?? true;
    const now = clock.now();
    const next = enabled ? nextOccurrence(checked.schedule, now) : null;
    const record: RoutineRecord = {
      id: newId(now),
      botId,
      name: checked.name,
      instruction: checked.instruction,
      schedule: checked.schedule,
      scheduleText: scheduleText(checked.schedule),
      enabled,
      missedPolicy: input.missedPolicy ?? "skip",
      nextRunAt: next === null ? null : iso(next),
      lastRunAt: null,
      lastRunStatus: null,
      createdAt: iso(now),
      updatedAt: iso(now),
    };
    hub.commit((emit) => {
      store.routines.insert(record);
      emit({ type: "routine.updated", routine: toRoutine(record) });
      this.savedNote(emit, record, "Saved");
    });
    scheduler.reschedule(record.id);
    return this.get(record.id);
  }

  /** Checks a change without saving it. Throws the same errors `update` would. */
  checkUpdate(id: string, patch: RoutinePatch): Routine {
    return toRoutine(this.changed(id, patch));
  }

  update(id: string, patch: RoutinePatch): Routine {
    const { store, hub, scheduler } = this.deps;
    const record = this.changed(id, patch);
    hub.commit((emit) => {
      store.routines.update(record);
      emit({ type: "routine.updated", routine: toRoutine(record) });
      this.savedNote(emit, record, "Updated");
    });
    scheduler.reschedule(id);
    return this.get(id);
  }

  /** The routine as it would be after a change, checked. */
  private changed(id: string, patch: RoutinePatch): RoutineRecord {
    const current = this.record(id);
    const now = this.deps.clock.now();
    const name = this.checkFields(
      current.botId,
      patch.name ?? current.name,
      patch.instruction ?? current.instruction,
      id,
    );
    const enabled = patch.enabled ?? current.enabled;
    const schedule = patch.schedule ? normalizeSchedule(patch.schedule) : current.schedule;
    const scheduleChanged = patch.schedule !== undefined;
    const turnedOn = enabled && !current.enabled;
    // An unchanged schedule is not checked again, so an old routine stays editable.
    if (scheduleChanged || turnedOn) validateSchedule(schedule, now);
    // A new schedule, or a switch, moves the next time. Anything else leaves it alone.
    let nextRunAt = current.nextRunAt;
    if (scheduleChanged || enabled !== current.enabled) {
      const next = enabled ? nextOccurrence(schedule, now) : null;
      nextRunAt = next === null ? null : iso(next);
    }
    return {
      ...current,
      name,
      instruction: patch.instruction ?? current.instruction,
      schedule,
      scheduleText: scheduleChanged ? scheduleText(schedule) : current.scheduleText,
      enabled,
      missedPolicy: patch.missedPolicy ?? current.missedPolicy,
      nextRunAt,
      updatedAt: iso(now),
    };
  }

  /** Deletes the routine and its history. A run it already queued carries on. */
  delete(id: string): void {
    const { store, hub, scheduler } = this.deps;
    this.record(id);
    hub.commit((emit) => {
      store.routines.delete(id);
      emit({ type: "routine.deleted", routineId: id });
    });
    scheduler.reschedule(id);
  }

  runNow(id: string, why?: string): RoutineRun {
    return this.deps.scheduler.runNow(id, why);
  }

  history(routineId: string): RoutineRun[] {
    this.record(routineId);
    return this.deps.scheduler.history(routineId);
  }

  private record(id: string): RoutineRecord {
    const record = this.deps.store.routines.get(id);
    if (!record) throw notFound("That routine");
    return record;
  }

  /** The `routine_saved` note in the bot's chat (master plan 6.1). */
  private savedNote(
    emit: Parameters<Parameters<EventHub["commit"]>[0]>[0],
    routine: RoutineRecord,
    verb: "Saved" | "Updated",
  ): void {
    const { store } = this.deps;
    const note = makeNote(
      "routine_saved",
      `${verb} routine "${routine.name}": ${routine.scheduleText} (${routine.schedule.tz}).${routine.enabled ? "" : " It is switched off."}`,
      { botId: routine.botId, runId: null, sessionId: null },
      this.deps.itemTime(routine.botId),
      routine.id,
    );
    store.items.insert(note);
    emit({ type: "item.added", item: note });
  }
}

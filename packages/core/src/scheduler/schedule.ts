import type { RoutineSchedule } from "@kivobot/contracts";
import { Cron } from "croner";
import cronstrue from "cronstrue";
import { CoreError } from "../errors";

// Schedule maths for routines (master plan 4.10): when a schedule fires next, how it reads in
// words, and whether it is allowed. Everything here is a pure function of its inputs, so the
// scheduler's tests run on a fake clock.

/** A cron schedule may not fire more often than this (packet T12, rule 9). */
export const MIN_INTERVAL_MS = 5 * 60_000;
/** How far ahead, in firings, the interval check looks. */
const CHECK_FIRINGS = 400;
/** And how far in time. A schedule that fires rarely is checked over this span. */
const CHECK_SPAN_MS = 3 * 366 * 86_400_000;
/** Counting missed firings stops here. The count reads "more than this many". */
export const MAX_COUNTED = 1_000;

/** An error whose message the bot or the user can act on. */
export class ScheduleError extends CoreError {
  constructor(message: string) {
    super("invalid", message);
    this.name = "ScheduleError";
  }
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function cronFor(expr: string, tz: string): Cron {
  try {
    return new Cron(expr, { timezone: tz });
  } catch {
    throw new ScheduleError(
      `"${expr}" is not a cron expression I can read. Use five fields: minute, hour, day of month, month, day of week. For example "0 9 * * 1-5" is 09:00 on weekdays.`,
    );
  }
}

/** The firing times of a cron expression after `afterMs`, in order, at most `limit`. */
function firingsAfter(expr: string, tz: string, afterMs: number, limit: number): number[] {
  const cron = cronFor(expr, tz);
  const out: number[] = [];
  let prev = new Date(afterMs);
  for (let i = 0; i < limit; i++) {
    const next = cron.nextRun(prev);
    if (!next) break;
    out.push(next.getTime());
    prev = next;
  }
  return out;
}

/**
 * Checks a schedule and throws a `ScheduleError` that says what to change. A cron expression
 * must have five fields and fire at most once every 5 minutes. A one-time schedule must lie
 * in the future.
 */
export function validateSchedule(schedule: RoutineSchedule, now: number): void {
  if (!isValidTimeZone(schedule.tz)) {
    throw new ScheduleError(
      `"${schedule.tz}" is not a time zone I know. Use a name such as "America/Chicago" or "Europe/London".`,
    );
  }
  if (schedule.kind === "once") {
    const at = Date.parse(schedule.at);
    if (Number.isNaN(at)) throw new ScheduleError(`"${schedule.at}" is not a date and time.`);
    if (at <= now) throw new ScheduleError("That time has already passed. Pick a time ahead.");
    return;
  }
  const expr = schedule.expr.trim().replace(/\s+/g, " ");
  if (expr.split(" ").length !== 5) {
    throw new ScheduleError(
      `"${schedule.expr}" does not have five fields. Use minute, hour, day of month, month, day of week. For example "0 9 * * 1-5" is 09:00 on weekdays.`,
    );
  }
  const times = firingsAfter(expr, schedule.tz, now, CHECK_FIRINGS).filter(
    (t) => t - now <= CHECK_SPAN_MS,
  );
  if (times.length === 0) {
    throw new ScheduleError(
      `"${schedule.expr}" never fires in the next three years. Check the day and month fields.`,
    );
  }
  let smallest = Number.POSITIVE_INFINITY;
  for (let i = 1; i < times.length; i++) {
    smallest = Math.min(smallest, (times[i] as number) - (times[i - 1] as number));
  }
  if (smallest < MIN_INTERVAL_MS) {
    const minutes = Math.max(1, Math.round(smallest / 60_000));
    throw new ScheduleError(
      `"${schedule.expr}" fires every ${minutes} minute${minutes === 1 ? "" : "s"} at times. A routine may fire at most once every 5 minutes. Use a schedule such as "*/5 * * * *" (every 5 minutes) or one that fires less often.`,
    );
  }
}

/**
 * The next firing strictly after `afterMs`, as epoch milliseconds, or null when there is none:
 * a one-time schedule that has passed, or a cron expression that never fires again.
 */
export function nextOccurrence(schedule: RoutineSchedule, afterMs: number): number | null {
  if (schedule.kind === "once") {
    const at = Date.parse(schedule.at);
    return at > afterMs ? at : null;
  }
  const next = cronFor(schedule.expr, schedule.tz).nextRun(new Date(afterMs));
  return next ? next.getTime() : null;
}

/** How many firings fall in `(fromMs, toMs]`, up to `MAX_COUNTED`. */
export function countBetween(schedule: RoutineSchedule, fromMs: number, toMs: number): number {
  if (schedule.kind === "once") {
    const at = Date.parse(schedule.at);
    return at > fromMs && at <= toMs ? 1 : 0;
  }
  const cron = cronFor(schedule.expr, schedule.tz);
  let count = 0;
  let prev = new Date(fromMs);
  while (count < MAX_COUNTED) {
    const next = cron.nextRun(prev);
    if (!next || next.getTime() > toMs) break;
    count++;
    prev = next;
  }
  return count;
}

/** "At 09:00 AM, Monday through Friday", or "Once, on Mon, 23 Nov 2026 at 09:00". */
export function scheduleText(schedule: RoutineSchedule): string {
  if (schedule.kind === "once") {
    try {
      const when = new Intl.DateTimeFormat("en-GB", {
        timeZone: schedule.tz,
        weekday: "short",
        day: "numeric",
        month: "short",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
      }).format(Date.parse(schedule.at));
      return `Once, on ${when}`;
    } catch {
      return `Once, at ${schedule.at}`;
    }
  }
  try {
    return cronstrue.toString(schedule.expr, { throwExceptionOnParseError: true });
  } catch {
    return schedule.expr;
  }
}

/** The schedule with the cron expression tidied: one space between fields. */
export function normalizeSchedule(schedule: RoutineSchedule): RoutineSchedule {
  return schedule.kind === "cron"
    ? { ...schedule, expr: schedule.expr.trim().replace(/\s+/g, " ") }
    : schedule;
}

/** The time of day and date of a firing in the schedule's own zone, for a note. */
export function formatIn(ms: number, tz: string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      weekday: "short",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).format(ms);
  } catch {
    return new Date(ms).toISOString();
  }
}

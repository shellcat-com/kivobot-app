import type { RoutineSchedule } from "@kivobot/contracts";
import { Cron } from "croner";
import cronstrue from "cronstrue";
import { t } from "../../../copy/en";
import type { WhenWord } from "../../chat/logic/format";

// Schedules for the routine editor (master plan 4.10): the simple choices a person picks,
// the cron expression each one makes, the words for it, and the next run times. The daemon
// runs the schedule with croner and words it with cronstrue. The preview uses the same two,
// so it shows what the daemon will do.

export type ScheduleChoice =
  | { kind: "daily"; time: string }
  | { kind: "weekdays"; time: string }
  | { kind: "weekly"; day: number; time: string }
  | { kind: "hourly"; minute: number }
  | { kind: "once"; date: string; time: string }
  | { kind: "custom"; expr: string };

export type ChoiceKind = ScheduleChoice["kind"];
export const CHOICE_KINDS: readonly ChoiceKind[] = [
  "daily",
  "weekdays",
  "weekly",
  "hourly",
  "once",
  "custom",
];

const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;
const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** "09:00" as [9, 0], or null. */
export function parseClock(time: string): [number, number] | null {
  const m = TIME.exec(time);
  return m ? [Number(m[1]), Number(m[2])] : null;
}

const pad = (n: number) => String(n).padStart(2, "0");

// ---- cron ----

/** Why croner refuses a cron expression or a time zone, in its own words. Null when it is fine. */
export function cronProblem(expr: string, tz: string): string | null {
  try {
    new Cron(expr.trim(), { timezone: tz }).nextRun();
    return null;
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    return text.replace(/^Cron\w*:\s*/, "");
  }
}

// ---- time zones ----

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(tz: string): Intl.DateTimeFormat {
  let f = formatters.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "numeric",
      second: "numeric",
    });
    formatters.set(tz, f);
  }
  return f;
}

/** True when the runtime knows this time zone. */
function validTimeZone(tz: string): boolean {
  try {
    formatter(tz);
    return true;
  } catch {
    return false;
  }
}

interface Wall {
  y: number;
  m: number;
  d: number;
  h: number;
  mi: number;
}

/** The wall clock in `tz` at an instant. */
export function wallClock(ms: number, tz: string): Wall {
  const parts: Record<string, number> = {};
  for (const p of formatter(tz).formatToParts(new Date(ms))) {
    if (p.type !== "literal") parts[p.type] = Number(p.value);
  }
  return {
    y: parts.year ?? 1970,
    m: parts.month ?? 1,
    d: parts.day ?? 1,
    h: (parts.hour ?? 0) % 24,
    mi: parts.minute ?? 0,
  };
}

function offsetAt(ms: number, tz: string): number {
  const w = wallClock(ms, tz);
  const asUtc = Date.UTC(w.y, w.m - 1, w.d, w.h, w.mi);
  return asUtc - Math.floor(ms / 60_000) * 60_000;
}

/** The instant a wall-clock time in `tz` happens. A time skipped by a clock change moves on. */
export function instantOf(wall: Wall, tz: string): number {
  const guess = Date.UTC(wall.y, wall.m - 1, wall.d, wall.h, wall.mi);
  const first = guess - offsetAt(guess, tz);
  return guess - offsetAt(first, tz);
}

// ---- next runs ----

/** Up to `count` run times after `from`, as ISO strings. croner works them out, as in the daemon. */
export function nextRuns(schedule: RoutineSchedule, from: Date, count = 3): string[] {
  if (schedule.kind === "once") {
    const at = Date.parse(schedule.at);
    return Number.isNaN(at) || at <= from.getTime() ? [] : [new Date(at).toISOString()];
  }
  try {
    return new Cron(schedule.expr.trim(), { timezone: schedule.tz })
      .nextRuns(count, from)
      .map((at) => at.toISOString());
  } catch {
    return [];
  }
}

// ---- choices ----

/** The schedule a choice makes, or null while the choice is incomplete or invalid. */
export function toSchedule(choice: ScheduleChoice, tz: string): RoutineSchedule | null {
  switch (choice.kind) {
    case "daily":
    case "weekdays":
    case "weekly": {
      const clock = parseClock(choice.time);
      if (!clock) return null;
      const [h, mi] = clock;
      const dow = choice.kind === "daily" ? "*" : choice.kind === "weekdays" ? "1-5" : choice.day;
      if (choice.kind === "weekly" && (choice.day < 0 || choice.day > 6)) return null;
      return { kind: "cron", expr: `${mi} ${h} * * ${dow}`, tz };
    }
    case "hourly":
      if (!Number.isInteger(choice.minute) || choice.minute < 0 || choice.minute > 59) return null;
      return { kind: "cron", expr: `${choice.minute} * * * *`, tz };
    case "once": {
      const clock = parseClock(choice.time);
      const date = DATE.exec(choice.date);
      if (!clock || !date || !validTimeZone(tz)) return null;
      const at = instantOf(
        { y: Number(date[1]), m: Number(date[2]), d: Number(date[3]), h: clock[0], mi: clock[1] },
        tz,
      );
      return { kind: "once", at: new Date(at).toISOString(), tz };
    }
    case "custom":
      return cronProblem(choice.expr, tz) === null
        ? { kind: "cron", expr: choice.expr.trim(), tz }
        : null;
  }
}

/** The simple choice that matches a saved schedule, or "custom". */
export function fromSchedule(schedule: RoutineSchedule): ScheduleChoice {
  if (schedule.kind === "once") {
    const w = validTimeZone(schedule.tz)
      ? wallClock(Date.parse(schedule.at), schedule.tz)
      : wallClock(Date.parse(schedule.at), "UTC");
    return {
      kind: "once",
      date: `${w.y}-${pad(w.m)}-${pad(w.d)}`,
      time: `${pad(w.h)}:${pad(w.mi)}`,
    };
  }
  const expr = schedule.expr.trim();
  const m = /^(\d{1,2}) (\d{1,2}|\*) \* \* (\*|1-5|[0-6])$/.exec(expr);
  if (m) {
    const mi = Number(m[1]);
    if (mi <= 59) {
      if (m[2] === "*")
        return m[3] === "*" ? { kind: "hourly", minute: mi } : { kind: "custom", expr };
      const h = Number(m[2]);
      if (h <= 23) {
        const time = `${pad(h)}:${pad(mi)}`;
        if (m[3] === "*") return { kind: "daily", time };
        if (m[3] === "1-5") return { kind: "weekdays", time };
        return { kind: "weekly", day: Number(m[3]), time };
      }
    }
  }
  return { kind: "custom", expr };
}

/** "9:00 AM" for "09:00". */
function clockWords(time: string, locale?: string): string {
  const clock = parseClock(time);
  if (!clock) return time;
  return new Date(Date.UTC(2000, 0, 1, clock[0], clock[1])).toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: "UTC",
  });
}

/** "Monday". Sunday is 0. */
export function dayName(day: number, locale?: string): string {
  // 2000-01-02 was a Sunday.
  return new Date(Date.UTC(2000, 0, 2 + day)).toLocaleDateString(locale, {
    weekday: "long",
    timeZone: "UTC",
  });
}

/** The schedule in words. A cron schedule reads as cronstrue writes it, as in the daemon. */
export function scheduleText(schedule: RoutineSchedule, locale?: string): string {
  if (schedule.kind === "cron") {
    try {
      return cronstrue.toString(schedule.expr.trim());
    } catch {
      return schedule.expr.trim();
    }
  }
  const choice = fromSchedule(schedule);
  if (choice.kind !== "once") return schedule.at;
  const date = DATE.exec(choice.date);
  const dateText = date
    ? new Date(Date.UTC(Number(date[1]), Number(date[2]) - 1, Number(date[3]))).toLocaleDateString(
        locale,
        { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" },
      )
    : choice.date;
  return t("panels.schedule.once", { date: dateText, time: clockWords(choice.time, locale) });
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The calendar day of an instant in `tz`, as a day count. */
function dayNumber(ms: number, tz: string): number {
  const w = wallClock(ms, tz);
  return Date.UTC(w.y, w.m - 1, w.d) / DAY_MS;
}

/**
 * When a run happens, on the clock of the routine's time zone: "in 20 minutes",
 * "tomorrow at 9:00 AM", or "on Mon, Nov 30 at 9:00 AM". `words` turns a word key into copy.
 */
export function whenInZone(
  iso: string,
  now: Date,
  tz: string,
  words: (word: WhenWord, vars: Record<string, string | number>) => string,
  locale?: string,
): string {
  const zone = validTimeZone(tz) ? tz : "UTC";
  const at = new Date(iso);
  const minutes = Math.round((at.getTime() - now.getTime()) / 60_000);
  if (minutes >= 0 && minutes < 60) {
    return minutes <= 1 ? words("soon", {}) : words("minutes", { n: minutes });
  }
  const time = at.toLocaleTimeString(locale, {
    hour: "numeric",
    minute: "2-digit",
    timeZone: zone,
  });
  const diff = dayNumber(at.getTime(), zone) - dayNumber(now.getTime(), zone);
  if (diff === 0) return words("today", { time });
  if (diff === 1) return words("tomorrow", { time });
  const date = at.toLocaleDateString(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: zone,
  });
  return words("later", { date, time });
}

/** Today's date and the next whole hour in `tz`, for a new "Once" routine. */
export function defaultOnce(now: Date, tz: string): { date: string; time: string } {
  const zone = validTimeZone(tz) ? tz : "UTC";
  const w = wallClock(now.getTime() + 60 * 60_000, zone);
  return { date: `${w.y}-${pad(w.m)}-${pad(w.d)}`, time: `${pad(w.h)}:00` };
}

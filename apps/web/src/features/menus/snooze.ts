// Snooze times (master plan 4.19 and 8.10). Pure, so the rules are easy to test with a fixed
// clock. The rules below read and build "wall" dates: Date objects whose local fields are the
// clock on the wall in the user's time zone (Settings.timeZone). toWall and fromWall convert
// at the edges, so "Tomorrow, 9:00 AM" is nine in that zone, whatever this computer's zone.

/** The wall clock in `timeZone` at `instant`, as a Date whose local fields show it. */
export function toWall(instant: Date, timeZone: string): Date {
  const fields = zoneFields(instant, timeZone);
  if (fields === null) return new Date(instant.getTime());
  const [y, mo, d, h, mi, s] = fields;
  return new Date(y, mo, d, h, mi, s, instant.getMilliseconds());
}

/** The instant at which the wall clock in `timeZone` shows `wall`'s local fields. */
export function fromWall(wall: Date, timeZone: string): Date {
  const asUtc = Date.UTC(
    wall.getFullYear(),
    wall.getMonth(),
    wall.getDate(),
    wall.getHours(),
    wall.getMinutes(),
    wall.getSeconds(),
    wall.getMilliseconds(),
  );
  const offsetAt = (ms: number) => {
    const f = zoneFields(new Date(ms), timeZone);
    if (f === null) return null;
    return Date.UTC(f[0], f[1], f[2], f[3], f[4], f[5]) - Math.floor(ms / 1000) * 1000;
  };
  const first = offsetAt(asUtc);
  if (first === null) return new Date(wall.getTime());
  // Once more at the guess, for a wall time on the other side of a clock change.
  const second = offsetAt(asUtc - first) ?? first;
  return new Date(asUtc - second);
}

const formatters = new Map<string, Intl.DateTimeFormat | null>();

type Fields = [number, number, number, number, number, number];

function zoneFields(instant: Date, timeZone: string): Fields | null {
  let format = formatters.get(timeZone);
  if (format === undefined) {
    try {
      format = new Intl.DateTimeFormat("en-US", {
        timeZone,
        hourCycle: "h23",
        year: "numeric",
        month: "numeric",
        day: "numeric",
        hour: "numeric",
        minute: "numeric",
        second: "numeric",
      });
    } catch {
      format = null; // An unknown zone: the computer's own clock is used.
    }
    formatters.set(timeZone, format);
  }
  if (format === null || Number.isNaN(instant.getTime())) return null;
  const parts = format.formatToParts(instant);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return [
    part("year"),
    part("month") - 1,
    part("day"),
    part("hour"),
    part("minute"),
    part("second"),
  ];
}

/** The presets for real instants: the rules run on the wall clock in `timeZone`. */
export function snoozePresetsIn(now: Date, timeZone: string): Preset[] {
  return snoozePresets(toWall(now, timeZone)).map((p) => ({ ...p, at: fromWall(p.at, timeZone) }));
}

export type PresetId = "oneHour" | "threeHours" | "evening" | "tomorrow" | "nextWeek";

export interface Preset {
  id: PresetId;
  at: Date;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** A date with no time means this hour of the morning. */
export const MORNING_HOUR = 9;
const EVENING_HOUR = 18;
const NIGHT_HOUR = 20;
/** Before this hour, "tomorrow" still means the coming morning (after midnight). */
const NIGHT_ENDS_HOUR = 6;

function at(day: Date, hour: number, minute = 0): Date {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour, minute, 0, 0);
}

function addDays(day: Date, n: number): Date {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + n);
}

/** The next whole minute after `ms`, so "In 1 hour" never shows a time that has seconds. */
function ceilMinute(ms: number): Date {
  return new Date(Math.ceil(ms / MINUTE) * MINUTE);
}

/**
 * The five presets with the time each resolves to. "This evening" is left out once it is less
 * than an hour away, because "In 1 hour" covers that. "Tomorrow" after midnight and before
 * 6:00 AM is the coming morning.
 */
export function snoozePresets(now: Date): Preset[] {
  const out: Preset[] = [
    { id: "oneHour", at: ceilMinute(now.getTime() + HOUR) },
    { id: "threeHours", at: ceilMinute(now.getTime() + 3 * HOUR) },
  ];
  const evening = at(now, EVENING_HOUR);
  if (evening.getTime() - now.getTime() >= HOUR) out.push({ id: "evening", at: evening });
  out.push({ id: "tomorrow", at: at(tomorrowDay(now), MORNING_HOUR) });
  out.push({ id: "nextWeek", at: nextMonday(now) });
  return out;
}

/**
 * The day "tomorrow" means. After midnight and before 6:00 AM it is the day that has just
 * begun, because the person has not slept yet. The Tomorrow preset and a typed "tom" share
 * this rule.
 */
export function tomorrowDay(now: Date): Date {
  return now.getHours() < NIGHT_ENDS_HOUR ? addDays(now, 0) : addDays(now, 1);
}

/**
 * Monday at 9:00 AM of next week, and at least two days away. On a Sunday the coming Monday
 * is tomorrow, which the Tomorrow preset already offers, so it is the Monday after that.
 */
export function nextMonday(now: Date): Date {
  const day = now.getDay(); // 0 Sunday … 6 Saturday
  const ahead = day === 0 ? 8 : 8 - day;
  return at(addDays(now, ahead), MORNING_HOUR);
}

export type WhenParts =
  | { kind: "today"; time: string }
  | { kind: "tomorrow"; time: string }
  | { kind: "week"; day: string; time: string }
  | { kind: "later"; date: string; time: string };

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function daysBetween(from: Date, to: Date): number {
  return Math.round((startOfDay(to) - startOfDay(from)) / (24 * HOUR));
}

/** "6:00 PM". */
export function clockTime(d: Date, locale?: string): string {
  return d.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
}

/**
 * How a wake time is written: "6:00 PM" today, "Tomorrow, 9:00 AM", "Mon, 9:00 AM" within a
 * week, else "Mon, Dec 7, 9:00 AM". The words come from copy.
 */
export function whenParts(target: Date, now: Date, locale?: string): WhenParts {
  const time = clockTime(target, locale);
  const diff = daysBetween(now, target);
  if (diff === 0) return { kind: "today", time };
  if (diff === 1) return { kind: "tomorrow", time };
  if (diff > 1 && diff < 7) {
    return { kind: "week", day: target.toLocaleDateString(locale, { weekday: "short" }), time };
  }
  const sameYear = target.getFullYear() === now.getFullYear();
  const date = target.toLocaleDateString(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
  return { kind: "later", date, time };
}

// ---- typed times ----

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const FILLER = new Set(["at", "on", "next", "this", "until", "the"]);

const UNITS: Record<string, number> = {
  m: MINUTE,
  min: MINUTE,
  mins: MINUTE,
  minute: MINUTE,
  minutes: MINUTE,
  h: HOUR,
  hr: HOUR,
  hrs: HOUR,
  hour: HOUR,
  hours: HOUR,
  d: 24 * HOUR,
  day: 24 * HOUR,
  days: 24 * HOUR,
  w: 7 * 24 * HOUR,
  week: 7 * 24 * HOUR,
  weeks: 7 * 24 * HOUR,
};

/** "sat", "satur", or "saturday" is Saturday. At least three letters. */
function weekdayIndex(word: string): number {
  if (word.length < 3) return -1;
  return WEEKDAYS.findIndex((d) => d.startsWith(word));
}

function monthIndex(word: string): number {
  if (word.length < 3) return -1;
  return MONTHS.findIndex((m) => word.startsWith(m));
}

/** "9", "9am", "9:30", "9.30pm", "21:00", "noon", "midnight". Null when it is not a time. */
export function parseClock(word: string): { hour: number; minute: number } | null {
  if (word === "noon") return { hour: 12, minute: 0 };
  if (word === "midnight") return { hour: 0, minute: 0 };
  const match = /^(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a|p)?$/.exec(word);
  if (!match) return null;
  let hour = Number(match[1]);
  const minute = match[2] === undefined ? 0 : Number(match[2]);
  const half = match[3]?.[0];
  if (minute > 59) return null;
  if (half) {
    if (hour < 1 || hour > 12) return null;
    if (half === "p" && hour < 12) hour += 12;
    if (half === "a" && hour === 12) hour = 0;
  } else if (hour > 23) {
    return null;
  }
  return { hour, minute };
}

/**
 * Reads a typed time, in the spirit of "sat 9am", "tom", "wed 8pm", "in 2 hours", "for 2
 * weeks", "tonight", "dec 3", "3 dec 5pm", or "2026-12-03 14:00". A day with no time means
 * 9:00 AM; a time with no day means the next time the clock shows it. Returns null when the
 * text is not understood. The result may be in the past; the caller checks.
 */
export function parseWhen(input: string, now: Date): Date | null {
  const text = input
    .trim()
    .toLowerCase()
    .replace(/[,]/g, " ")
    .replace(/\s+(am|pm)\b/g, "$1")
    .replace(/\s+/g, " ");
  if (!text) return null;

  // "in 2 hours", "for 30 min", "2h", "3 days"
  const span = /^(?:in |for )?(\d+(?:\.\d+)?|an?|one) ?([a-z]+)$/.exec(text);
  if (span?.[1] && span[2] && UNITS[span[2]] !== undefined) {
    const n = /^\d/.test(span[1]) ? Number(span[1]) : 1;
    return ceilMinute(now.getTime() + n * (UNITS[span[2]] as number));
  }

  // "2026-12-03" or "2026-12-03 14:00"
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[ t](.+))?$/.exec(text);
  if (iso) {
    const clock = iso[4] ? parseClock(iso[4]) : { hour: MORNING_HOUR, minute: 0 };
    if (!clock) return null;
    const d = new Date(
      Number(iso[1]),
      Number(iso[2]) - 1,
      Number(iso[3]),
      clock.hour,
      clock.minute,
    );
    return Number.isNaN(d.getTime()) ? null : d;
  }

  const words = text.split(" ").filter((w) => !FILLER.has(w));
  let day: Date | null = null;
  let clock: { hour: number; minute: number } | null = null;
  let monthDay: { month: number; date: number } | null = null;
  const nextWord = /\bnext\b/.test(text);

  for (let i = 0; i < words.length; i++) {
    const w = words[i] as string;
    if (w === "today") day = now;
    else if (w === "tom" || w === "tmr" || w === "tomorrow" || w === "tmrw") day = tomorrowDay(now);
    else if (w === "tonight") {
      day ??= now;
      clock ??= { hour: NIGHT_HOUR, minute: 0 };
    } else if (w === "evening") {
      day ??= now;
      clock ??= { hour: EVENING_HOUR, minute: 0 };
    } else if (w === "morning") clock ??= { hour: MORNING_HOUR, minute: 0 };
    else if (w === "afternoon") clock ??= { hour: 14, minute: 0 };
    else if (w === "week" && nextWord) day = nextMonday(now);
    else if (weekdayIndex(w) >= 0) {
      const target = weekdayIndex(w);
      let ahead = (target - now.getDay() + 7) % 7;
      if (ahead === 0) ahead = 7;
      day = addDays(now, ahead);
    } else if (monthIndex(w) >= 0) {
      const month = monthIndex(w);
      const before = Number(words[i - 1]);
      const after = Number(words[i + 1]);
      if (Number.isInteger(after) && after >= 1 && after <= 31) {
        monthDay = { month, date: after };
        i++;
      } else if (Number.isInteger(before) && before >= 1 && before <= 31) {
        monthDay = { month, date: before };
      } else return null;
    } else if (/^\d{1,2}$/.test(w) && monthIndex(words[i + 1] ?? "") >= 0) {
      // A day before its month ("3 dec"): the month reads it.
    } else {
      const c = parseClock(w);
      if (!c) return null;
      clock = c;
    }
  }

  if (monthDay) {
    let year = now.getFullYear();
    const candidate = new Date(year, monthDay.month, monthDay.date);
    if (candidate.getTime() < startOfDay(now)) year++;
    day = new Date(year, monthDay.month, monthDay.date);
    if (day.getDate() !== monthDay.date) return null;
  }

  if (day === null && clock === null) return null;
  if (day === null && clock !== null) {
    const today = at(now, clock.hour, clock.minute);
    return today.getTime() > now.getTime() ? today : at(addDays(now, 1), clock.hour, clock.minute);
  }
  const base = day as Date;
  const c = clock ?? { hour: MORNING_HOUR, minute: 0 };
  return at(base, c.hour, c.minute);
}

/** Keeps the time of `time`, on the day of `day`. Used when a day is picked on the calendar. */
export function onDay(day: Date, time: Date): Date {
  return at(day, time.getHours(), time.getMinutes());
}

/** The 42 days of a six-week month grid starting on Monday. */
export function monthGrid(month: Date): Date[] {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const lead = (first.getDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => addDays(first, i - lead));
}

/** `day`, or today when `day` is before it. Keeps calendar focus off days that cannot be picked. */
export function notBeforeToday(day: Date, today: Date): Date {
  return startOfDay(day) < startOfDay(today) ? addDays(today, 0) : day;
}

export function sameDay(a: Date, b: Date): boolean {
  return startOfDay(a) === startOfDay(b);
}

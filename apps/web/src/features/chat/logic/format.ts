// Dates and times written the way people say them (DESIGN.md, content voice).

const DAY_MS = 24 * 60 * 60 * 1000;

/** The local calendar day of a time, as "2026-11-23". Used to place date separators. */
export function dayKey(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** How many local days `iso` is after `now`'s day. Negative for the past. */
export function daysFrom(iso: string, now: Date): number {
  return Math.round((startOfDay(new Date(iso)) - startOfDay(now)) / DAY_MS);
}

/** "Today", "Yesterday", "Monday", "Mon, Nov 16", or "Mon, Nov 16, 2025". */
export function dayLabel(
  iso: string,
  now: Date,
  words: { today: string; yesterday: string },
  locale?: string,
): string {
  const diff = daysFrom(iso, now);
  if (diff === 0) return words.today;
  if (diff === -1) return words.yesterday;
  const d = new Date(iso);
  if (diff < 0 && diff > -7) return d.toLocaleDateString(locale, { weekday: "long" });
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
}

/** "4:02 PM". */
export function timeLabel(iso: string, locale?: string): string {
  return new Date(iso).toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
}

export type WhenWord = "soon" | "minutes" | "today" | "tomorrow" | "later";

/**
 * When something happens, as people say it: "in 20 minutes", "at 4:00 PM",
 * "tomorrow at 9:00 AM", or "on Mon, Nov 30 at 9:00 AM". `words` turns a word key and its
 * slots into copy.
 */
export function whenLabel(
  iso: string,
  now: Date,
  words: (word: WhenWord, vars: Record<string, string | number>) => string,
  locale?: string,
): string {
  const at = new Date(iso);
  const minutes = Math.round((at.getTime() - now.getTime()) / 60_000);
  if (minutes >= 0 && minutes < 60) {
    return minutes <= 1 ? words("soon", {}) : words("minutes", { n: minutes });
  }
  const time = timeLabel(iso, locale);
  const diff = daysFrom(iso, now);
  if (diff === 0) return words("today", { time });
  if (diff === 1) return words("tomorrow", { time });
  const date = at.toLocaleDateString(locale, { weekday: "short", month: "short", day: "numeric" });
  return words("later", { date, time });
}

/** A valid time string, or null. */
export function parseTime(value: string | null): string | null {
  if (value === null) return null;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

import type { SearchHit, SearchKind } from "@kivobot/contracts";

// The search's pure parts (T38): filters to request params, hits grouped by bot, an excerpt
// cut into marked and plain parts, and the words for times and days.

/**
 * True when the text has something to look for: a word or a phrase that is not left out
 * with -. The daemon reads the text the same way (packages/store/src/search/query.ts).
 */
export function hasWordsToFind(text: string): boolean {
  const kept = text.replace(/(^|\s)-"[^"]*("|$)/g, " ").replace(/(^|\s)-\S+/g, " ");
  return /[\p{L}\p{N}]/u.test(kept);
}

export type WhenFilter = "any" | "today" | "week" | "month";
export const WHEN_FILTERS: WhenFilter[] = ["any", "today", "week", "month"];

export interface SearchFilters {
  botId: string | null;
  kind: SearchKind | null;
  when: WhenFilter;
}

export const NO_FILTERS: SearchFilters = { botId: null, kind: null, when: "any" };

export function hasFilters(f: SearchFilters): boolean {
  return f.botId !== null || f.kind !== null || f.when !== "any";
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** The start of a time filter, as an ISO time, or null for any time. Local midnight for today. */
export function fromFor(when: WhenFilter, now: Date): string | null {
  if (when === "any") return null;
  const midnight = new Date(now);
  midnight.setHours(0, 0, 0, 0);
  if (when === "today") return midnight.toISOString();
  const days = when === "week" ? 6 : 29;
  return new Date(midnight.getTime() - days * DAY_MS).toISOString();
}

/** The params of `search.query` for this text and these filters. */
export function queryParams(
  text: string,
  filters: SearchFilters,
  now: Date,
  cursor?: string,
): {
  text: string;
  botId?: string;
  kind?: SearchKind;
  from?: string;
  cursor?: string;
} {
  const from = fromFor(filters.when, now);
  return {
    text,
    ...(filters.botId === null ? {} : { botId: filters.botId }),
    ...(filters.kind === null ? {} : { kind: filters.kind }),
    ...(from === null ? {} : { from }),
    ...(cursor === undefined ? {} : { cursor }),
  };
}

export interface HitGroup {
  botId: string;
  hits: SearchHit[];
}

/**
 * Hits grouped by bot. The group with the newest hit comes first, and each group keeps the
 * hits newest first, as they came.
 */
export function groupByBot(hits: SearchHit[]): HitGroup[] {
  const groups = new Map<string, HitGroup>();
  for (const hit of hits) {
    let group = groups.get(hit.botId);
    if (!group) {
      group = { botId: hit.botId, hits: [] };
      groups.set(hit.botId, group);
    }
    group.hits.push(hit);
  }
  return [...groups.values()];
}

/** An excerpt as parts to draw, the matched ones marked. Bad or overlapping marks are skipped. */
export function excerptParts(
  excerpt: string,
  marks: Array<[number, number]>,
): Array<{ text: string; mark: boolean }> {
  const parts: Array<{ text: string; mark: boolean }> = [];
  let at = 0;
  for (const [start, end] of [...marks].sort((a, b) => a[0] - b[0])) {
    if (start < at || end > excerpt.length || end <= start) continue;
    if (start > at) parts.push({ text: excerpt.slice(at, start), mark: false });
    parts.push({ text: excerpt.slice(start, end), mark: true });
    at = end;
  }
  if (at < excerpt.length) parts.push({ text: excerpt.slice(at), mark: false });
  return parts;
}

function sameDay(a: Date, b: Date): boolean {
  return a.toDateString() === b.toDateString();
}

/** "9:41 AM" today, "Yesterday", "Mon", or "Nov 3" (with the year when it is not this year). */
export function hitTime(
  iso: string,
  now: Date,
  words: { yesterday: string },
  locale?: string,
): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return "";
  if (sameDay(at, now))
    return at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  if (sameDay(at, new Date(now.getTime() - DAY_MS))) return words.yesterday;
  if (now.getTime() - at.getTime() < 6 * DAY_MS)
    return at.toLocaleDateString(locale, { weekday: "short" });
  return at.toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    ...(at.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

/** Today's date as YYYY-MM-DD in a time zone. */
export function dayIn(ms: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" }).format(ms);
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

/**
 * A History day (YYYY-MM-DD, already in the user's time zone) as people say it: "Today",
 * "Yesterday", "Monday", or "Mon, Nov 3" (with the year when it is not this year).
 */
export function historyDayLabel(
  day: string,
  now: number,
  timeZone: string,
  words: { today: string; yesterday: string },
  locale?: string,
): string {
  const today = dayIn(now, timeZone);
  if (day === today) return words.today;
  if (day === dayIn(now - DAY_MS, timeZone)) return words.yesterday;
  // Noon UTC on that date, drawn in UTC, names the same calendar day everywhere.
  const date = new Date(`${day}T12:00:00.000Z`);
  if (Number.isNaN(date.getTime())) return day;
  const daysAgo = (Date.parse(`${today}T12:00:00.000Z`) - date.getTime()) / DAY_MS;
  if (daysAgo > 0 && daysAgo < 7) {
    return date.toLocaleDateString(locale, { weekday: "long", timeZone: "UTC" });
  }
  return date.toLocaleDateString(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
    ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
  });
}

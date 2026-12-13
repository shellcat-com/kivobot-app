import type {
  Connection,
  ConnectionUsage,
  LimitState,
  ProviderLimits,
  UsageTotals,
} from "@kivobot/contracts";
import { t } from "../../copy/en";

// Words and numbers for the usage summary in Your menu (T32). Pure, so they are easy to test.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "5-hour", "Weekly", "3-day". A window of unknown length is a plain "Limit". */
export function windowName(minutes: number | null): string {
  if (minutes === null) return t("yourMenu.usage.window.other");
  if (minutes === 300) return t("yourMenu.usage.window.fiveHour");
  if (minutes === 7 * 24 * 60) return t("yourMenu.usage.window.weekly");
  if (minutes % (24 * 60) === 0) return t("yourMenu.usage.window.days", { n: minutes / 1440 });
  if (minutes % 60 === 0) return t("yourMenu.usage.window.hours", { n: minutes / 60 });
  return t("yourMenu.usage.window.other");
}

/** 980, "51.2k", "1.3M". */
export function compactNumber(n: number, locale?: string): string {
  return new Intl.NumberFormat(locale, {
    notation: "compact",
    maximumFractionDigits: n >= 1000 ? 1 : 0,
  }).format(n);
}

/** "3 runs · 51.2k tokens", or "1 run" when no tokens were counted. */
export function totalsText(totals: UsageTotals, locale?: string): string {
  const runs =
    totals.runs === 1 ? t("yourMenu.usage.oneRun") : t("yourMenu.usage.runs", { n: totals.runs });
  const tokens = totals.inputTokens + totals.outputTokens;
  if (tokens === 0) return runs;
  return `${runs} · ${t("yourMenu.usage.tokens", { n: compactNumber(tokens, locale) })}`;
}

/** Where and how to print a time: the user's time zone from Settings, and a locale. */
export interface TimeFormat {
  timeZone?: string;
  locale?: string;
}

/** The calendar day of a time in a time zone, as YYYY-MM-DD. */
function dayKey(ms: number, timeZone?: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" }).format(ms);
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

function format(ms: number, f: TimeFormat, options: Intl.DateTimeFormatOptions): string {
  try {
    return new Date(ms).toLocaleString(f.locale, { ...options, timeZone: f.timeZone });
  } catch {
    return new Date(ms).toLocaleString(f.locale, options);
  }
}

const TIME: Intl.DateTimeFormatOptions = { hour: "numeric", minute: "2-digit" };

/**
 * When a limit resets, short: "in 45 min", "3:00 PM", "Thu", "Nov 30". Null when the time is
 * unknown or already past. Days and times are in the user's time zone.
 */
export function resetShort(
  iso: string | null,
  now = Date.now(),
  f: TimeFormat = {},
): string | null {
  if (!iso) return null;
  const at = Date.parse(iso);
  const diff = at - now;
  if (Number.isNaN(diff) || diff <= 0) return null;
  if (diff < HOUR) return t("yourMenu.usage.minutes", { n: Math.max(1, Math.ceil(diff / MINUTE)) });
  if (dayKey(at, f.timeZone) === dayKey(now, f.timeZone)) return format(at, f, TIME);
  if (diff < 6 * DAY) return format(at, f, { weekday: "short" });
  return format(at, f, { month: "short", day: "numeric" });
}

/** "Resets in 45 min", "Resets 3:00 PM", "Resets tomorrow, 9:00 AM", "Resets Thu 9:00 AM". */
export function resetText(iso: string | null, now = Date.now(), f: TimeFormat = {}): string | null {
  if (!iso) return null;
  const at = Date.parse(iso);
  const diff = at - now;
  if (Number.isNaN(diff) || diff <= 0) return null;
  if (diff < HOUR) {
    const n = Math.max(1, Math.ceil(diff / MINUTE));
    return t("yourMenu.usage.resetsIn", { time: t("yourMenu.usage.minutes", { n }) });
  }
  const time = format(at, f, TIME);
  const day = dayKey(at, f.timeZone);
  let when: string;
  if (day === dayKey(now, f.timeZone)) when = time;
  else if (day === dayKey(now + DAY, f.timeZone)) when = t("yourMenu.usage.tomorrow", { time });
  else if (diff < 6 * DAY) when = `${format(at, f, { weekday: "short" })} ${time}`;
  else when = format(at, f, { month: "short", day: "numeric" });
  return t("yourMenu.usage.resets", { time: when });
}

/**
 * Limits as they stand at `now`, for a summary that ages while the menu is open. The same rule
 * as the daemon's (packages/core/src/usage/limits.ts): a window that has reset shows 0 % with
 * no reset time, and once the overall reset time has passed the state follows the windows.
 */
export function limitsNow(limits: ProviderLimits, now: number): ProviderLimits {
  const gone = (iso: string | null) => iso !== null && Date.parse(iso) <= now;
  const windows = limits.windows.map((w) =>
    gone(w.resetsAt) ? { ...w, usedPercent: 0, resetsAt: null } : w,
  );
  if (!gone(limits.resetsAt)) return { ...limits, windows };
  const top = Math.max(0, ...windows.map((w) => w.usedPercent));
  const state: LimitState = top >= 100 ? "reached" : top >= 80 ? "close" : "ok";
  const binding = windows
    .filter((w) => w.usedPercent === top && w.resetsAt !== null)
    .map((w) => w.resetsAt as string)
    .sort()
    .at(-1);
  return { ...limits, windows, state, resetsAt: state === "ok" ? null : (binding ?? null) };
}

export type LimitTone = "neutral" | "warning" | "danger";

export function stateTone(state: LimitState): LimitTone {
  if (state === "reached") return "danger";
  if (state === "close") return "warning";
  return "neutral";
}

/** A window's bar colour, from how full it is. The percentage is always printed beside it. */
export function windowTone(usedPercent: number): LimitTone {
  if (usedPercent >= 100) return "danger";
  if (usedPercent >= 80) return "warning";
  return "neutral";
}

/**
 * What a provider's limit line shows: its windows, a state with no figures, or a note that
 * there is no data. A provider on a plan whose engine has not reported yet says so; a free,
 * local, or API-key provider has no limit data to show.
 */
export type LimitView =
  | { kind: "windows" }
  | { kind: "state"; state: LimitState }
  | { kind: "none"; text: string };

export function limitView(usage: ConnectionUsage, connection: Connection | undefined): LimitView {
  const limits = usage.limits;
  if (limits && limits.windows.length > 0) return { kind: "windows" };
  if (limits) return { kind: "state", state: limits.state };
  const waiting = connection?.billing === "plan";
  return {
    kind: "none",
    text: waiting ? t("yourMenu.usage.afterRun") : t("yourMenu.usage.noLimitData"),
  };
}

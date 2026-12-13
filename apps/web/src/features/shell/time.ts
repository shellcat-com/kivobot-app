import { useSyncExternalStore } from "react";
import { t } from "../../copy/en";

// Short times for the roster and the providers header. Written as people say them.

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** "now", "5m", "9:41 AM", "Mon", "Nov 3". For a roster row's time. */
export function rosterTime(iso: string | null, now = Date.now(), locale?: string): string {
  if (!iso) return "";
  const at = new Date(iso);
  const diff = now - at.getTime();
  if (Number.isNaN(diff)) return "";
  if (diff < MINUTE) return t("shell.time.now");
  if (diff < HOUR) return t("shell.time.minutes", { n: Math.floor(diff / MINUTE) });
  const today = new Date(now);
  if (at.toDateString() === today.toDateString()) {
    return at.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  }
  if (diff < 6 * DAY) return at.toLocaleDateString(locale, { weekday: "short" });
  return at.toLocaleDateString(locale, { month: "short", day: "numeric" });
}

/** "just now", "2m ago", "3h ago", "2d ago". Null when there is no time. */
export function ago(iso: string | null, now = Date.now()): string | null {
  if (!iso) return null;
  const diff = now - new Date(iso).getTime();
  if (Number.isNaN(diff)) return null;
  if (diff < MINUTE) return t("shell.time.justNow");
  if (diff < HOUR) return t("shell.time.minutesAgo", { n: Math.floor(diff / MINUTE) });
  if (diff < DAY) return t("shell.time.hoursAgo", { n: Math.floor(diff / HOUR) });
  return t("shell.time.daysAgo", { n: Math.floor(diff / DAY) });
}

// One shared clock for every time the roster shows. It ticks on each new minute while
// something listens, so "5m" becomes "6m" without each row keeping its own timer.
let minuteNow = Date.now();
let minuteTimer: ReturnType<typeof setTimeout> | null = null;
const minuteListeners = new Set<() => void>();

function scheduleMinute() {
  const wait = MINUTE - (Date.now() % MINUTE) + 50;
  minuteTimer = setTimeout(minuteTick, wait);
}

/** One tick of the minute clock. The timer calls it; tests call it too. */
export function minuteTick(): void {
  if (minuteTimer !== null) clearTimeout(minuteTimer);
  minuteTimer = null;
  minuteNow = Date.now();
  // A copy: a listener may leave, or a new one may join, while the tick runs.
  for (const listener of [...minuteListeners]) listener();
  // The last listener may have left during the tick, and one that joined has set the timer.
  if (minuteListeners.size > 0 && minuteTimer === null) scheduleMinute();
}

function subscribeMinute(listener: () => void): () => void {
  minuteListeners.add(listener);
  if (minuteTimer === null) {
    minuteNow = Date.now();
    scheduleMinute();
  }
  return () => {
    minuteListeners.delete(listener);
    if (minuteListeners.size === 0 && minuteTimer !== null) {
      clearTimeout(minuteTimer);
      minuteTimer = null;
    }
  };
}

/** The time now, updated at the start of every minute. All callers share one timer. */
export function useMinuteTick(): number {
  return useSyncExternalStore(
    subscribeMinute,
    () => minuteNow,
    () => minuteNow,
  );
}

/** How many timers the minute clock runs. For tests. */
export function minuteTimers(): number {
  return minuteTimer === null ? 0 : 1;
}

export { subscribeMinute };

import type { Bot } from "@kivobot/contracts";
import { BellRing, Clock, Pause } from "lucide-react";
import { useSyncExternalStore } from "react";
import { t } from "../../copy/en";
import { whenText } from "./format";
import { isSnoozedNow } from "./labels";
import { useIsWoken } from "./woken";

// Small marks beside a bot's name in the roster (the shell's `rosterRowMark` slot): Snoozed
// with its wake time, Paused, and Back from snooze. Each is an icon and a word, never a colour
// alone.

const MINUTE = 60_000;

// One clock for every row: it ticks each minute while any row shows, so a wake time moves
// from "Tomorrow, 9:00 AM" to "9:00 AM" after midnight.
let minute = new Date();
let timer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (timer === null) {
    minute = new Date();
    timer = setInterval(() => {
      minute = new Date();
      for (const l of listeners) l();
    }, MINUTE);
  }
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && timer !== null) {
      clearInterval(timer);
      timer = null;
    }
  };
}

export function useMinute(): Date {
  return useSyncExternalStore(
    subscribe,
    () => minute,
    () => minute,
  );
}

export interface Marks {
  snoozedUntil: Date | null;
  paused: boolean;
  back: boolean;
}

export function marksFor(bot: Bot, woken: boolean, now: Date): Marks {
  return {
    snoozedUntil:
      isSnoozedNow(bot, now.getTime()) && bot.snoozedUntil ? new Date(bot.snoozedUntil) : null,
    paused: bot.paused,
    back: woken && bot.snoozedUntil === null,
  };
}

/** The marks in words, for the row's description. Null when the row has none. */
export function markWords(marks: Marks, now: Date): string | null {
  const parts: string[] = [];
  if (marks.snoozedUntil) {
    parts.push(t("menus.mark.snoozed", { when: whenText(marks.snoozedUntil, now) }));
  }
  if (marks.paused) parts.push(t("menus.mark.pausedLabel"));
  if (marks.back) parts.push(t("menus.mark.back"));
  return parts.length > 0 ? parts.join(". ") : null;
}

export function useMarkWords(bot: Bot): string | null {
  const now = useMinute();
  const woken = useIsWoken(bot.id);
  return markWords(marksFor(bot, woken, now), now);
}

export function RowMark({ bot }: { bot: Bot }) {
  const now = useMinute();
  const woken = useIsWoken(bot.id);
  return <RowMarkView marks={marksFor(bot, woken, now)} now={now} />;
}

const mark = "inline-flex shrink-0 items-center gap-1 text-caption font-medium";

/** The marks themselves. The row's description reads them, so they are hidden from it. */
export function RowMarkView({ marks, now }: { marks: Marks; now: Date }) {
  if (!marks.snoozedUntil && !marks.paused && !marks.back) return null;
  return (
    <span aria-hidden="true" className="inline-flex min-w-0 items-center gap-2">
      {marks.snoozedUntil ? (
        <span data-testid="mark-snoozed" className={`${mark} min-w-0 text-muted`}>
          <Clock className="size-3.5 shrink-0" strokeWidth={1.5} />
          <span className="truncate tabular-nums">{whenText(marks.snoozedUntil, now)}</span>
        </span>
      ) : null}
      {marks.paused ? (
        <span data-testid="mark-paused" className={`${mark} text-warning`}>
          <Pause className="size-3.5" strokeWidth={1.5} />
          {t("menus.mark.paused")}
        </span>
      ) : null}
      {marks.back ? (
        // An icon alone keeps the name readable; the row's description says it in words.
        <span data-testid="mark-back" title={t("menus.mark.back")} className={`${mark} text-muted`}>
          <BellRing className="size-3.5" strokeWidth={1.5} />
        </span>
      ) : null}
    </span>
  );
}

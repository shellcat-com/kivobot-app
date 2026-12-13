import type { HistoryDay } from "@kivobot/contracts";
import { Button, Skeleton } from "@kivobot/ui";
import { ChevronRight, CircleAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useAppStore, useSettings } from "../../hooks";
import type { DetailsSlotProps } from "../panels";
import { historyDayLabel } from "./logic";
import { openChatAt } from "./open";

// The History list in a bot's details (T38): the days its chat has messages, newest first,
// with a count for each. Picking a day opens the chat at its first message.

/** Days shown before "Show all". */
export const HISTORY_SHOWN = 7;

type Load =
  | { state: "loading" }
  | { state: "error"; reason: string }
  | { state: "ready"; days: HistoryDay[] };

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function countText(n: number): string {
  return n === 1 ? t("search.history.oneMessage") : t("search.history.messages", { n });
}

export function HistoryList(props: DetailsSlotProps) {
  const { bot } = props;
  const { settings } = useSettings();
  const timeZone = settings?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  // A new message, or a cleared chat, changes the list: reload when the chat's items change.
  const version = useAppStore((s) => s.chats[bot.id]?.ids.length ?? 0);
  const [load, setLoad] = useState<Load>({ state: "loading" });
  const [tick, setTick] = useState(0);
  const [all, setAll] = useState(false);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `version` and `tick` reload it.
  useEffect(() => {
    let cancelled = false;
    call("search.days", { botId: bot.id })
      .then((r) => {
        if (!cancelled) setLoad({ state: "ready", days: r.days });
      })
      .catch((error: unknown) => {
        if (!cancelled) setLoad({ state: "error", reason: reasonOf(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [bot.id, version, tick]);

  if (load.state === "loading") {
    return (
      <div className="flex flex-col gap-1" aria-busy="true" data-testid="history-loading">
        <span className="sr-only" role="status">
          {t("search.history.loading")}
        </span>
        <Skeleton className="h-8 rounded-control" />
        <Skeleton className="h-8 rounded-control" />
      </div>
    );
  }
  if (load.state === "error") {
    return (
      <div role="alert" className="flex flex-wrap items-center gap-2 text-small text-danger">
        <CircleAlert className="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
        <span className="min-w-0 flex-1">
          {t("search.history.failed", { reason: load.reason })}
        </span>
        <Button variant="secondary" onClick={() => setTick((n) => n + 1)}>
          {t("search.history.retry")}
        </Button>
      </div>
    );
  }
  if (load.days.length === 0) {
    return <p className="text-small text-muted">{t("search.history.empty")}</p>;
  }

  const now = Date.now();
  const words = { today: t("search.today"), yesterday: t("search.yesterday") };
  const shown = all ? load.days : load.days.slice(0, HISTORY_SHOWN);
  return (
    <div className="flex flex-col gap-1" data-testid="history-list">
      <p className="text-small text-muted">{t("search.history.help")}</p>
      <ul className="flex flex-col">
        {shown.map((day) => {
          const label = historyDayLabel(day.day, now, timeZone, words);
          const count = countText(day.count);
          return (
            <li key={day.day}>
              <button
                type="button"
                onClick={() => void openChatAt(bot.id, day.firstItemId, day.firstAt)}
                aria-label={t("search.history.open", { day: label, count })}
                data-testid="history-day"
                className="flex h-(--menu-row-height) w-full items-center gap-2 rounded-control px-2 text-left text-body text-fg hover:bg-(--hover-wash) focus-visible:outline-2 focus-visible:outline-accent"
              >
                <span className="min-w-0 flex-1 truncate">{label}</span>
                <span className="shrink-0 text-caption text-muted tabular-nums">{count}</span>
                <ChevronRight
                  className="size-4 shrink-0 text-faint"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </button>
            </li>
          );
        })}
      </ul>
      {load.days.length > HISTORY_SHOWN ? (
        <Button
          variant="text"
          className="self-start"
          onClick={() => setAll((v) => !v)}
          data-testid="history-show-all"
        >
          {all
            ? t("search.history.showFewer")
            : t("search.history.showAll", { n: load.days.length })}
        </Button>
      ) : null}
    </div>
  );
}

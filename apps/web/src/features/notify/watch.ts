import type { Bot, Run } from "@kivobot/contracts";
import { t } from "../../copy/en";
import { useAppStore } from "../../state/store";
import type { AppState } from "../../state/types";
import { type NotifyMessage, notify, setBadge } from "./notify";

// Turns changes in the store into notifications and the badge count (T35): a run that
// finished, a run that failed, and a bot that started to need the user. Only what changes
// while the page is open: nothing for the first snapshot, and nothing for a run that ended
// long ago (a replay after the page reconnects).

/** A run that ended longer ago than this is old news. */
export const RECENT_MS = 2 * 60_000;

function ended(run: Run | undefined, status: Run["status"]): boolean {
  return run?.status === status;
}

function recent(run: Run, now: number): boolean {
  if (run.endedAt === null) return false;
  return now - Date.parse(run.endedAt) <= RECENT_MS;
}

function bodyFor(bot: Bot): string {
  return bot.status.preview.trim() || t("notify.finished");
}

/** Why a bot needs the user: its waiting question first, else its waiting approval. */
function needsBody(state: AppState, botId: string): string {
  const question = Object.values(state.questions).some(
    (q) => q.botId === botId && q.status === "pending",
  );
  if (question) return t("notify.question");
  const approval = Object.values(state.approvals).find(
    (a) => a.botId === botId && a.status === "pending",
  );
  return approval?.title
    ? t("notify.approval", { title: approval.title })
    : t("notify.approvalPlain");
}

/** The notifications a change from `prev` to `next` calls for. Pure, so it is easy to test. */
export function changesToNotify(prev: AppState, next: AppState, now: number): NotifyMessage[] {
  if (!prev.ready || !next.ready) return [];
  const out: NotifyMessage[] = [];
  if (next.runs !== prev.runs) {
    for (const run of Object.values(next.runs)) {
      // A helper's run reports to its bot, not to the user.
      if (run.trigger === "helper") continue;
      const before = prev.runs[run.id];
      if (before === run) continue;
      const bot = next.bots[run.botId];
      if (!bot || !recent(run, now)) continue;
      if (run.status === "completed" && !ended(before, "completed")) {
        out.push({ kind: "finished", botId: bot.id, title: bot.name, body: bodyFor(bot) });
      } else if (run.status === "failed" && !ended(before, "failed")) {
        const reason = run.error?.message.trim();
        out.push({
          kind: "failed",
          botId: bot.id,
          title: bot.name,
          body: reason ? t("notify.failedWith", { reason }) : t("notify.failed"),
        });
      }
    }
  }
  if (next.bots !== prev.bots) {
    for (const bot of Object.values(next.bots)) {
      const before = prev.bots[bot.id];
      if (!before || before.status.needsYou || !bot.status.needsYou) continue;
      out.push({
        kind: "needs-you",
        botId: bot.id,
        title: bot.name,
        body: needsBody(next, bot.id),
      });
    }
  }
  return out;
}

/**
 * How many bots need the user now: the tab title's "(n)" and the Mac app's Dock badge.
 * Hidden bots don't count, as in the roster: the user put them out of sight.
 */
export function needsYouCount(state: Pick<AppState, "bots">): number {
  return Object.values(state.bots).filter((b) => b.status.needsYou && !b.hidden).length;
}

/** Starts watching the store. Returns the function that stops it. */
export function watchStore(): () => void {
  let count = -1;
  const unsubscribe = useAppStore.subscribe((next, prev) => {
    for (const n of changesToNotify(prev, next, Date.now())) void notify(n);
    const now = needsYouCount(next);
    if (now !== count) {
      count = now;
      setBadge(now);
    }
  });
  return unsubscribe;
}

import type { BillingKind, Item, Run, RunStatus } from "@kivobot/contracts";
import { t } from "../../../copy/en";
import type { AppState } from "../../../state/types";

// What a finished reply says about its run (T49): the footer line, and whether "Try again"
// shows. Pure functions, with store selectors that share one pass over the items.

const ACTIVE: readonly RunStatus[] = [
  "queued",
  "starting",
  "running",
  "waiting_approval",
  "waiting_user",
];

/**
 * "under 1 s", "8 s", "2 min 14 s", "1 h 3 min". Under a minute in seconds, over an hour in
 * minutes. Less than a second never reads "0 s".
 */
export function durationLabel(ms: number): string {
  if (!(ms >= 1000)) return t("replies.footer.underSecond");
  const total = Math.round(ms / 1000);
  if (total < 60) return t("replies.footer.seconds", { s: total });
  const minutes = Math.floor(total / 60);
  if (minutes < 60) {
    const s = total % 60;
    return s === 0
      ? t("replies.footer.minutesOnly", { m: minutes })
      : t("replies.footer.minutes", { m: minutes, s });
  }
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? t("replies.footer.hoursOnly", { h }) : t("replies.footer.hours", { h, m });
}

const DOLLARS = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

/** "$0.04", or "<$0.01" above zero and below one cent. */
export function costLabel(usd: number): string {
  if (usd > 0 && usd < 0.01) return t("replies.footer.costUnderCent");
  return DOLLARS.format(usd);
}

/**
 * The footer line under the last reply of a finished run, such as
 * "Took 2 min 14 s · 6 tools · $0.04". A run that did not complete says "Stopped after
 * 12 s" and shows no cost. null while the run has not ended or never started.
 *
 * The time is the run's start to its end. The run record does not say how long the run
 * waited for an approval or an answer, so the line says "Took", which stays true with a wait.
 */
export function footerText(input: {
  run: Pick<Run, "status" | "startedAt" | "endedAt" | "usage">;
  tools: number;
  billing: BillingKind | null;
}): string | null {
  const { run, tools, billing } = input;
  if (ACTIVE.includes(run.status) || run.startedAt === null || run.endedAt === null) return null;
  const ms = Date.parse(run.endedAt) - Date.parse(run.startedAt);
  const time = durationLabel(ms);
  const completed = run.status === "completed";
  const parts = [
    completed
      ? t("replies.footer.took", { time })
      : ms >= 1000
        ? t("replies.footer.stopped", { time })
        : t("replies.footer.stoppedUnderSecond"),
  ];
  if (tools === 1) parts.push(t("replies.footer.tool"));
  else if (tools > 1) parts.push(t("replies.footer.tools", { n: tools }));
  const cost = run.usage?.costUsd;
  if (completed && billing === "api_key" && typeof cost === "number") parts.push(costLabel(cost));
  return parts.join(" · ");
}

export interface RunItems {
  /** The id of the run's last bot message in the main chat. */
  lastReplyId: string | null;
  /** The run's tool calls. */
  tools: number;
}

const EMPTY: RunItems = { lastReplyId: null, tools: 0 };

/** One pass over every item, kept until the items change. Item ids are ULIDs, so they sort. */
const cache = new WeakMap<Record<string, Item>, Map<string, RunItems>>();

export function runItemsOf(items: Record<string, Item>, runId: string): RunItems {
  let byRun = cache.get(items);
  if (!byRun) {
    byRun = new Map();
    for (const item of Object.values(items)) {
      if (item.runId === null || item.fromHelper) continue;
      const entry = byRun.get(item.runId) ?? { lastReplyId: null, tools: 0 };
      if (item.kind === "tool_call") entry.tools++;
      else if (
        item.kind === "bot_message" &&
        (entry.lastReplyId === null || item.id > entry.lastReplyId)
      )
        entry.lastReplyId = item.id;
      byRun.set(item.runId, entry);
    }
    cache.set(items, byRun);
  }
  return byRun.get(runId) ?? EMPTY;
}

interface BotRuns {
  latestId: string | null;
  busy: boolean;
}

const runCache = new WeakMap<Record<string, Run>, Map<string, BotRuns>>();

/** The bot's own latest run (not a helper's), and whether any of its runs is still going. */
export function latestRunOf(runs: Record<string, Run>, botId: string): BotRuns {
  let byBot = runCache.get(runs);
  if (!byBot) {
    byBot = new Map();
    for (const run of Object.values(runs)) {
      if (run.parentRunId !== null || run.helper !== null) continue;
      const entry = byBot.get(run.botId) ?? { latestId: null, busy: false };
      if (ACTIVE.includes(run.status)) entry.busy = true;
      if (entry.latestId === null || run.id > entry.latestId) entry.latestId = run.id;
      byBot.set(run.botId, entry);
    }
    runCache.set(runs, byBot);
  }
  return byBot.get(botId) ?? { latestId: null, busy: false };
}

const chatOf = (botId: string, groupId: string | null | undefined) => `${botId}|${groupId ?? ""}`;

/** The time of the oldest item the page holds, for each chat. */
const oldestCache = new WeakMap<Record<string, Item>, Map<string, string>>();

/**
 * Whether the page holds every item of a run. A chat loads from its newest item back, so it
 * does when it also holds an item of the same chat from before the run was queued. When it
 * does not, the page's own count of the run's tool calls can be short.
 */
export function holdsWholeRun(s: Pick<AppState, "items" | "runs">, runId: string): boolean {
  const run = s.runs[runId];
  if (!run) return false;
  let oldest = oldestCache.get(s.items);
  if (!oldest) {
    oldest = new Map();
    for (const item of Object.values(s.items)) {
      const key = chatOf(item.botId, item.groupId);
      const at = oldest.get(key);
      if (at === undefined || item.createdAt < at) oldest.set(key, item.createdAt);
    }
    oldestCache.set(s.items, oldest);
  }
  const at = oldest.get(chatOf(run.botId, run.groupId));
  return at !== undefined && at < run.queuedAt;
}

/** The tool calls a run made itself, from every item of the run. A helper's are left out. */
export function toolCallsIn(items: readonly Item[]): number {
  return items.filter((i) => i.kind === "tool_call" && !i.fromHelper).length;
}

/**
 * The footer line for a bot message: only on the last reply of its finished run. `counted`
 * is the daemon's count of the run's tool calls. The page holds only the part of a chat it
 * has loaded, so its own count can be short for a long run; it is used until the daemon's
 * count is known.
 */
export function selectFooter(
  s: Pick<AppState, "items" | "runs" | "bots" | "connections">,
  itemId: string,
  runId: string | null,
  counted?: number,
): string | null {
  if (runId === null) return null;
  const run = s.runs[runId];
  if (!run || run.parentRunId !== null || run.helper !== null) return null;
  const info = runItemsOf(s.items, runId);
  if (info.lastReplyId !== itemId) return null;
  const bot = s.bots[run.botId];
  const billing = bot ? (s.connections[bot.connectionId]?.billing ?? null) : null;
  return footerText({ run, tools: counted ?? info.tools, billing });
}

/**
 * Try again shows on the last reply of the bot's latest run, while the bot is idle, and only
 * when the user's own message started that run. A routine, another bot's question, a hand-off,
 * or a helper started the others, and running those again is not the user repeating a message.
 */
export function selectCanTryAgain(
  s: Pick<AppState, "items" | "runs">,
  itemId: string,
  runId: string | null,
): boolean {
  if (runId === null) return false;
  const run = s.runs[runId];
  if (run?.trigger !== "user") return false;
  // A failed run already has Try again on its "run failed" note; one button is enough.
  if (run.status === "failed") return false;
  const { latestId, busy } = latestRunOf(s.runs, run.botId);
  return !busy && latestId === runId && runItemsOf(s.items, runId).lastReplyId === itemId;
}

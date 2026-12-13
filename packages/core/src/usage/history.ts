import type { UsageHistory, UsageTotals } from "@kivobot/contracts";
import type { RunRecord } from "../ports";
import { dayIn } from "../runs";

// The usage history (M2, T35): runs and tokens per day, per bot, and per provider, from the
// `RunUsage` stored on each run. A run counts on the day it started, in the user's time zone.

const DAY_MS = 24 * 60 * 60 * 1000;
/** Runs are listed by when they were queued; one can wait in the queue for days first. */
const QUEUE_SLACK_MS = 8 * DAY_MS;

export const HISTORY_DAYS = 30;

function emptyTotals(): UsageTotals {
  return { runs: 0, inputTokens: 0, outputTokens: 0, costUsd: null, costRuns: 0 };
}

function add(totals: UsageTotals, run: RunRecord): void {
  totals.runs += 1;
  totals.inputTokens += run.usage?.inputTokens ?? 0;
  totals.outputTokens += run.usage?.outputTokens ?? 0;
  if (run.usage?.costUsd !== undefined) {
    totals.costUsd = (totals.costUsd ?? 0) + run.usage.costUsd;
    totals.costRuns += 1;
  }
}

/** The calendar day `n` days before `day` (YYYY-MM-DD), by plain date arithmetic. */
export function dayBefore(day: string, n: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y ?? 1970, (m ?? 1) - 1, (d ?? 1) - n)).toISOString().slice(0, 10);
}

/** How far back to list runs for a history of `days` days. */
export function historySince(now: number, days: number): string {
  return new Date(now - days * DAY_MS - QUEUE_SLACK_MS).toISOString();
}

/** Adds up runs into the history of the `days` days that end today. */
export function usageHistory(
  runs: readonly RunRecord[],
  options: { now: number; timeZone: string; days?: number },
): UsageHistory {
  const count = Math.min(HISTORY_DAYS, Math.max(1, options.days ?? HISTORY_DAYS));
  const to = dayIn(options.now, options.timeZone);
  const from = dayBefore(to, count - 1);
  const days = new Map<string, UsageTotals>();
  for (let i = count - 1; i >= 0; i--) days.set(dayBefore(to, i), emptyTotals());
  const bots = new Map<string, UsageTotals>();
  const connections = new Map<string, UsageTotals>();
  const total = emptyTotals();
  for (const run of runs) {
    if (run.startedAt === null) continue;
    const day = days.get(dayIn(Date.parse(run.startedAt), options.timeZone));
    if (!day) continue;
    add(day, run);
    add(total, run);
    const bot = bots.get(run.botId) ?? emptyTotals();
    add(bot, run);
    bots.set(run.botId, bot);
    if (run.connectionId !== null) {
      const connection = connections.get(run.connectionId) ?? emptyTotals();
      add(connection, run);
      connections.set(run.connectionId, connection);
    }
  }
  const byRuns = (a: { totals: UsageTotals }, b: { totals: UsageTotals }) =>
    b.totals.runs - a.totals.runs ||
    b.totals.inputTokens + b.totals.outputTokens - (a.totals.inputTokens + a.totals.outputTokens);
  return {
    from,
    to,
    days: [...days].map(([day, totals]) => ({ day, totals })),
    bots: [...bots].map(([botId, totals]) => ({ botId, totals })).sort(byRuns),
    connections: [...connections]
      .map(([connectionId, totals]) => ({ connectionId, totals }))
      .sort(byRuns),
    total,
  };
}

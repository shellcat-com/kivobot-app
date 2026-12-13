import type { SpendingLimits, SpendingScope } from "@kivobot/contracts";
import type { RunRecord } from "../ports";
import { dayIn } from "../runs";

// Spending limits (M2, T39): what providers billed per token cost today and this month, and
// which limit a new run on one of them would go over. A run counts on the day it started, in
// the user's time zone, with the cost its engine reported in `RunUsage`.

/** What was spent in the current day and month, in US dollars. */
export interface Spend {
  /** YYYY-MM-DD in the user's time zone. */
  day: string;
  /** YYYY-MM. */
  month: string;
  /** Today, across every provider billed per token. */
  allDay: number;
  /** Per connection id. */
  byProvider: Map<string, { day: number; month: number }>;
}

/** A limit at or over its share: the scope, the provider, the limit, and what was spent. */
export interface LimitState {
  scope: SpendingScope;
  /** null for the overall daily limit. */
  connectionId: string | null;
  limitUsd: number;
  spentUsd: number;
}

/** A notice goes out once a limit is this far used. */
export const WARN_SHARE = 0.8;

/** How far back to read runs for this month's spend: a month plus a week of waiting. */
export const MONTH_LOOKBACK_MS = 40 * 24 * 60 * 60 * 1000;

/**
 * Adds up the reported costs of runs that started today and this month. `metered` says which
 * connections bill per token; runs on the others cost nothing here.
 */
export function measureSpend(
  runs: readonly RunRecord[],
  metered: (connectionId: string) => boolean,
  now: number,
  timeZone: string,
): Spend {
  const day = dayIn(now, timeZone);
  const month = day.slice(0, 7);
  const byProvider = new Map<string, { day: number; month: number }>();
  let allDay = 0;
  for (const run of runs) {
    const cost = run.usage?.costUsd;
    if (cost === undefined || cost <= 0) continue;
    if (run.startedAt === null || run.connectionId === null) continue;
    if (!metered(run.connectionId)) continue;
    const runDay = dayIn(Date.parse(run.startedAt), timeZone);
    if (runDay.slice(0, 7) !== month) continue;
    const entry = byProvider.get(run.connectionId) ?? { day: 0, month: 0 };
    entry.month += cost;
    if (runDay === day) {
      entry.day += cost;
      allDay += cost;
    }
    byProvider.set(run.connectionId, entry);
  }
  return { day, month, allDay, byProvider };
}

/** Every limit that applies to a run on `connectionId`, with what was spent against it. */
export function limitsFor(
  limits: SpendingLimits,
  spend: Spend,
  connectionId: string,
): LimitState[] {
  const own = limits.providers[connectionId];
  const spent = spend.byProvider.get(connectionId) ?? { day: 0, month: 0 };
  const out: LimitState[] = [];
  if (own?.dailyUsd != null)
    out.push({ scope: "provider_day", connectionId, limitUsd: own.dailyUsd, spentUsd: spent.day });
  if (own?.monthlyUsd != null)
    out.push({
      scope: "provider_month",
      connectionId,
      limitUsd: own.monthlyUsd,
      spentUsd: spent.month,
    });
  if (limits.dailyUsd !== null)
    out.push({
      scope: "all_day",
      connectionId: null,
      limitUsd: limits.dailyUsd,
      spentUsd: spend.allDay,
    });
  return out;
}

/** The first limit a new run on `connectionId` would go over, or null when it may start. */
export function reachedLimit(
  limits: SpendingLimits,
  spend: Spend,
  connectionId: string,
): LimitState | null {
  return limitsFor(limits, spend, connectionId).find((l) => l.spentUsd >= l.limitUsd) ?? null;
}

/**
 * Every limit that is 80 % used or more, once each: the overall limit is listed once even
 * when several providers count toward it. `connections` are the metered ones.
 */
export function nearLimits(
  limits: SpendingLimits,
  spend: Spend,
  connections: readonly string[],
): LimitState[] {
  const seen = new Set<string>();
  const out: LimitState[] = [];
  for (const id of connections) {
    for (const state of limitsFor(limits, spend, id)) {
      const key = `${state.scope}:${state.connectionId ?? ""}`;
      if (seen.has(key)) continue;
      seen.add(key);
      if (state.spentUsd >= state.limitUsd * WARN_SHARE) out.push(state);
    }
  }
  return out;
}

/** $4.10, $0.25, $1,200.00. */
export function dollars(usd: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(usd);
}

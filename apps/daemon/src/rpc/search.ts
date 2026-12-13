import type { HistoryDay, SearchHit } from "@kivobot/contracts";
import { dayIn } from "@kivobot/core/runs";
import { matchExpression, parseQuery } from "@kivobot/store/search";
import { clearsOf } from "./data";
import { type HandlerMap, RpcFailure } from "./types";

// search.* (M2, T38): find chat items by their words, and the days a bot's chat has
// messages. A chat cleared in the last 10 seconds (data.clearHistory) is left out of both,
// as it is left out of the chat itself.

/** The History list holds at most this many days, the newest. */
export const HISTORY_DAYS_MAX = 1_000;

export const handlers: HandlerMap = {
  "search.query": (params, ctx) => {
    const { store, runtime } = ctx;
    const indexing = store.search.progress();
    const match = matchExpression(params.text);
    const ignoredTerms = parseQuery(params.text).ignored;
    if (match === null) return { hits: [], nextCursor: null, indexing, ignoredTerms };
    if (params.cursor !== undefined && !/^\d{1,15}$/.test(params.cursor)) {
      throw new RpcFailure("invalid", "That page of results has expired. Search again.");
    }
    const clears = clearsOf(runtime);
    const botIds = params.botId !== undefined ? [params.botId] : store.bots.list().map((b) => b.id);
    const hidden: Array<{ botId: string; upTo: number }> = [];
    for (const botId of botIds) {
      const upTo = clears.hiddenUpTo(botId);
      if (upTo !== null) hidden.push({ botId, upTo: Date.parse(upTo) });
    }
    const page = store.search.query({
      match,
      ...(params.botId === undefined ? {} : { botId: params.botId }),
      ...(params.kind === undefined ? {} : { kind: params.kind }),
      ...(params.from === undefined ? {} : { from: Date.parse(params.from) }),
      ...(params.to === undefined ? {} : { to: Date.parse(params.to) }),
      ...(params.cursor === undefined ? {} : { cursor: params.cursor }),
      hidden,
    });
    const hits: SearchHit[] = page.rows.map((row) => ({
      itemId: row.itemId,
      botId: row.botId,
      runId: row.runId,
      ...(row.groupId === null ? {} : { groupId: row.groupId }),
      kind: row.kind,
      createdAt: new Date(row.createdAt).toISOString(),
      excerpt: row.excerpt,
      marks: row.marks,
    }));
    return { hits, nextCursor: page.nextCursor, indexing, ignoredTerms };
  },

  "search.days": (params, ctx) => {
    const { store, runtime } = ctx;
    const bot = store.bots.get(params.botId);
    if (!bot) throw new RpcFailure("not_found", "That bot was not found.");
    const timeZone = runtime.settings().timeZone;
    const hidden = clearsOf(runtime).hiddenUpTo(bot.id);
    const buckets = store.search.dayBuckets(
      bot.id,
      hidden === null ? undefined : Date.parse(hidden),
    );
    // Every time zone's offset is a whole number of quarter hours, so a bucket never spans
    // two days.
    const days = new Map<string, HistoryDay>();
    for (const bucket of buckets) {
      const day = dayIn(bucket.at, timeZone);
      const seen = days.get(day);
      if (!seen) {
        days.set(day, {
          day,
          count: bucket.count,
          firstItemId: bucket.firstItemId,
          firstAt: new Date(bucket.firstAt).toISOString(),
        });
        continue;
      }
      seen.count += bucket.count;
      if (bucket.firstAt < Date.parse(seen.firstAt)) {
        seen.firstItemId = bucket.firstItemId;
        seen.firstAt = new Date(bucket.firstAt).toISOString();
      }
    }
    const sorted = [...days.values()].sort((a, b) => (a.day < b.day ? 1 : -1));
    return { days: sorted.slice(0, HISTORY_DAYS_MAX) };
  },
};

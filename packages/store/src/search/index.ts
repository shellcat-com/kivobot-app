import type { Database } from "bun:sqlite";
import type { ItemKind, SearchKind } from "@kivobot/contracts";
import { MARK_CLOSE, MARK_OPEN, readSnippet } from "./query";
import {
  indexedWhere,
  SEARCH_COLUMNS,
  SEARCH_DDL,
  SEARCH_DROP,
  SEARCH_META_KEY,
  SEARCH_TABLE,
  SEARCH_VERSION,
  valuesOf,
} from "./schema";

// Full-text search over chat items (T38). See schema.ts for what is indexed and how it stays
// current. This file builds the index for rows written before it existed, a batch at a time,
// and answers searches and the History list.

export { matchExpression, parseQuery, readSnippet } from "./query";
export { INDEXED_KINDS, SEARCH_TABLE, SEARCH_VERSION } from "./schema";

/** Items per search page. */
export const SEARCH_PAGE = 50;

/** How far the first build has come. `total` is the rows to look at, `done` those looked at. */
export interface BuildProgress {
  done: number;
  total: number;
}

interface BuildState {
  version: number;
  /** The highest rowid the first build covers. Rows after it come in through the triggers. */
  target: number;
  /** The highest rowid built so far. */
  cursor: number;
  done: number;
  total: number;
}

export interface SearchQuery {
  /** The FTS5 expression from `matchExpression`. */
  match: string;
  botId?: string;
  kind?: SearchKind;
  /** Milliseconds: items at or after `from`, and before `to`. */
  from?: number;
  to?: number;
  cursor?: string;
  /** Items hidden by a clear that can still be undone: per bot, everything up to this time. */
  hidden?: Array<{ botId: string; upTo: number }>;
  limit?: number;
}

export interface SearchRow {
  itemId: string;
  botId: string;
  runId: string | null;
  /** M2, T41. The group chat of the item, or null for a bot's own chat. */
  groupId: string | null;
  kind: ItemKind;
  createdAt: number;
  excerpt: string;
  marks: Array<[number, number]>;
}

/** Messages per quarter hour of a bot's chat, for the History list. */
export interface DayBucket {
  /** The quarter hour's start, in milliseconds. */
  at: number;
  count: number;
  firstItemId: string;
  firstAt: number;
}

export interface SearchIndex {
  /** The first build's progress, or null once it is done. */
  progress(): BuildProgress | null;
  /** Indexes up to `batch` more old rows. Returns the progress after, or null when done. */
  buildStep(batch?: number): BuildProgress | null;
  /** Drops the index and starts the first build again. */
  rebuild(): void;
  query(query: SearchQuery): { rows: SearchRow[]; nextCursor: string | null };
  /** The bot's main-chat messages in quarter-hour buckets, after `after` (ms) when given. */
  dayBuckets(botId: string, after?: number): DayBucket[];
}

const KIND_FILTER: Record<SearchKind, string> = {
  mine: "kind = 'user_message'",
  replies: "kind = 'bot_message'",
  tools: "kind = 'tool_call'",
  cards: "kind IN ('approval', 'question')",
  helpers: "kind = 'helper'",
  files: "kind = 'user_message'",
};

/** A cursor is the last hit's rowid. */
function readCursor(cursor: string | undefined): number | null {
  if (cursor === undefined || !/^\d{1,15}$/.test(cursor)) return null;
  return Number(cursor);
}

function readState(sqlite: Database): BuildState | null {
  const row = sqlite.query("SELECT value FROM meta WHERE key = ?").get(SEARCH_META_KEY) as {
    value: string;
  } | null;
  if (!row) return null;
  try {
    const state = JSON.parse(row.value) as BuildState;
    return typeof state.version === "number" ? state : null;
  } catch {
    return null;
  }
}

function writeState(sqlite: Database, state: BuildState): void {
  sqlite
    .query(
      "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
    )
    .run(SEARCH_META_KEY, JSON.stringify(state));
}

function inTransaction<T>(sqlite: Database, fn: () => T): T {
  if (sqlite.inTransaction) return fn();
  sqlite.run("BEGIN IMMEDIATE");
  try {
    const out = fn();
    sqlite.run("COMMIT");
    return out;
  } catch (error) {
    sqlite.run("ROLLBACK");
    throw error;
  }
}

/** Makes the table and the triggers, and plans the first build when they are new. */
function ensure(sqlite: Database, fresh: boolean): void {
  inTransaction(sqlite, () => {
    const state = readState(sqlite);
    const exists =
      sqlite
        .query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?")
        .get(SEARCH_TABLE) !== null;
    // A migration that rebuilds `items` drops its triggers, and the rowids may change with
    // it. Then the index starts again.
    const { triggers } = sqlite
      .query(
        "SELECT count(*) AS triggers FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'items' AND name LIKE 'items_search_%'",
      )
      .get() as { triggers: number };
    if (!fresh && exists && triggers === 3 && state?.version === SEARCH_VERSION) return;
    for (const statement of SEARCH_DROP) sqlite.run(statement);
    for (const statement of SEARCH_DDL) sqlite.run(statement);
    // The triggers cover every row from here on. The rows already there are built later.
    const { target, total } = sqlite
      .query("SELECT coalesce(max(rowid), 0) AS target, count(*) AS total FROM items")
      .get() as { target: number; total: number };
    writeState(sqlite, { version: SEARCH_VERSION, target, cursor: 0, done: 0, total });
  });
}

export function searchIndex(sqlite: Database): SearchIndex {
  ensure(sqlite, false);

  // Prepared once. The page query's text depends on the filters, so those are cached by text.
  const pages = new Map<string, ReturnType<Database["query"]>>();
  const pageQuery = (where: string[]) => {
    const sql = `SELECT rowid AS rid, item_id AS itemId, bot_id AS botId, kind,
        created_at AS createdAt
      FROM ${SEARCH_TABLE} WHERE ${where.join(" AND ")}
      ORDER BY rowid DESC LIMIT ?`;
    let query = pages.get(sql);
    if (!query) {
      query = sqlite.query(sql);
      pages.set(sql, query);
    }
    return query;
  };
  const runOf = sqlite.query(
    "SELECT run_id AS runId, group_id AS groupId FROM items WHERE rowid = ? AND id = ?",
  );
  const snippetOf = sqlite.query(
    `SELECT snippet(${SEARCH_TABLE}, -1, '${MARK_OPEN}', '${MARK_CLOSE}', '…', 16) AS snip
     FROM ${SEARCH_TABLE} WHERE ${SEARCH_TABLE} MATCH ? AND rowid = ?`,
  );

  const progressOf = (state: BuildState | null): BuildProgress | null =>
    state && state.cursor < state.target ? { done: state.done, total: state.total } : null;

  return {
    progress: () => progressOf(readState(sqlite)),

    buildStep(batch = 2_000) {
      return inTransaction(sqlite, () => {
        const state = readState(sqlite);
        if (!state || state.cursor >= state.target) return null;
        // The next `batch` rows by rowid, with gaps from deleted rows skipped.
        const last = sqlite
          .query(
            "SELECT max(rowid) AS last, count(*) AS n FROM (SELECT rowid FROM items WHERE rowid > ? AND rowid <= ? ORDER BY rowid LIMIT ?)",
          )
          .get(state.cursor, state.target, batch) as { last: number | null; n: number };
        const upTo = last.last ?? state.target;
        // A row changed since the triggers came is in the index already: write it again.
        sqlite
          .query(`DELETE FROM ${SEARCH_TABLE} WHERE rowid > ? AND rowid <= ?`)
          .run(state.cursor, upTo);
        sqlite
          .query(
            `INSERT INTO ${SEARCH_TABLE} (rowid, ${SEARCH_COLUMNS})
             SELECT i.rowid, ${valuesOf("i")} FROM items i
             WHERE i.rowid > ? AND i.rowid <= ? AND ${indexedWhere("i")}`,
          )
          .run(state.cursor, upTo);
        const next: BuildState = {
          ...state,
          cursor: upTo,
          done: Math.min(state.total, state.done + last.n),
        };
        if (next.cursor >= next.target) next.done = next.total;
        writeState(sqlite, next);
        return progressOf(next);
      });
    },

    rebuild() {
      ensure(sqlite, true);
    },

    query(q) {
      const limit = q.limit ?? SEARCH_PAGE;
      const match = q.kind === "files" ? `files : (${q.match})` : q.match;
      // First the page: rowids and the small columns only, sorted by time. Snippets cost a
      // read of the whole text, so they are made after, for the rows on the page alone.
      const where: string[] = [`${SEARCH_TABLE} MATCH ?`];
      const args: Array<string | number> = [match];
      if (q.botId !== undefined) {
        // A user's message in a group chat is stored under the first bot it went to. It
        // counts for every bot it went to: each has a run that it started (T41).
        where.push(
          "(bot_id = ? OR item_id IN (SELECT trigger_ref FROM runs WHERE bot_id = ? AND group_id IS NOT NULL AND trigger = 'user'))",
        );
        args.push(q.botId, q.botId);
      }
      if (q.kind !== undefined) where.push(KIND_FILTER[q.kind]);
      if (q.from !== undefined) {
        where.push("created_at >= ?");
        args.push(q.from);
      }
      if (q.to !== undefined) {
        where.push("created_at < ?");
        args.push(q.to);
      }
      for (const h of q.hidden ?? []) {
        // A clear covers the bot's own chat, not its messages in groups (T41).
        where.push(
          `NOT (bot_id = ? AND created_at <= ? AND (SELECT i.group_id FROM items i WHERE i.rowid = ${SEARCH_TABLE}.rowid) IS NULL)`,
        );
        args.push(h.botId, h.upTo);
      }
      const cursor = readCursor(q.cursor);
      if (cursor !== null) {
        where.push("rowid < ?");
        args.push(cursor);
      }
      args.push(limit + 1);
      const rows = pageQuery(where).all(...args) as Array<{
        rid: number;
        itemId: string;
        botId: string;
        kind: ItemKind;
        createdAt: number;
      }>;
      const page = rows.slice(0, limit);
      const lastRow = page[page.length - 1];
      const out: SearchRow[] = [];
      for (const r of page) {
        // The item itself, as a check that the index row is not stale.
        const item = runOf.get(r.rid, r.itemId) as {
          runId: string | null;
          groupId: string | null;
        } | null;
        if (!item) continue;
        const snip = snippetOf.get(match, r.rid) as { snip: string | null } | null;
        out.push({
          itemId: r.itemId,
          botId: r.botId,
          runId: item.runId,
          groupId: item.groupId,
          kind: r.kind,
          createdAt: r.createdAt,
          ...readSnippet(snip?.snip ?? ""),
        });
      }
      return {
        rows: out,
        nextCursor: rows.length > limit && lastRow ? String(lastRow.rid) : null,
      };
    },

    dayBuckets(botId, after) {
      // With one min() in the query, SQLite takes the bare `id` from the row with that min.
      return sqlite
        .query(
          `SELECT (created_at / 900000) * 900000 AS at, count(*) AS count,
             min(created_at) AS firstAt, id AS firstItemId
           FROM items
           WHERE bot_id = ? AND kind IN ('user_message', 'bot_message') AND from_helper = 0
             AND group_id IS NULL AND created_at > ?
           GROUP BY created_at / 900000`,
        )
        .all(botId, after ?? -1) as DayBucket[];
    },
  };
}

import type { Item } from "@kivobot/contracts";
import type { ItemsRepo } from "@kivobot/core/ports";
import { and, asc, desc, eq, inArray, isNull, lt, lte, or, type SQL, sql } from "drizzle-orm";
import { fromJson, toIso, toJson, toMs } from "../convert";
import type { Db } from "../db";
import { items } from "../schema";

type Row = typeof items.$inferSelect;

/** Cards stay in the main chat even when a helper's run made them (master plan 6.1). */
const CARD_KINDS = ["approval", "question"];

function toRow(item: Item): Row {
  const { id, botId, runId, sessionId, createdAt, updatedAt, fromHelper, kind, groupId, ...data } =
    item;
  const streaming = "streaming" in item ? item.streaming : false;
  return {
    id,
    botId,
    runId,
    sessionId,
    kind,
    data: toJson(data),
    streaming,
    fromHelper,
    createdAt: toMs(createdAt),
    updatedAt: toMs(updatedAt),
    groupId: groupId ?? null,
  };
}

function fromRow(r: Row): Item {
  return {
    ...fromJson<Record<string, unknown>>(r.data),
    id: r.id,
    botId: r.botId,
    runId: r.runId,
    sessionId: r.sessionId,
    kind: r.kind,
    fromHelper: r.fromHelper,
    createdAt: toIso(r.createdAt),
    updatedAt: toIso(r.updatedAt),
    // Left out of an item of a bot's own chat, as before T41.
    ...(r.groupId === null ? {} : { groupId: r.groupId }),
  } as Item;
}

/** One page of the rows that match `scope`, oldest first, older than `before`. */
function pageOf(
  db: Db,
  scope: SQL,
  query: { before?: string; limit: number; mainChatOnly: boolean },
): { items: Item[]; hasMore: boolean } {
  const conditions: SQL[] = [scope];
  if (query.mainChatOnly) {
    const main = or(eq(items.fromHelper, false), inArray(items.kind, CARD_KINDS));
    if (main) conditions.push(main);
  }
  if (query.before !== undefined) {
    const anchor = db
      .select({ createdAt: items.createdAt, id: items.id })
      .from(items)
      .where(and(eq(items.id, query.before), scope))
      .get();
    if (!anchor) return { items: [], hasMore: false };
    const older = or(
      lt(items.createdAt, anchor.createdAt),
      and(eq(items.createdAt, anchor.createdAt), lt(items.id, anchor.id)),
    );
    if (older) conditions.push(older);
  }
  const rows = db
    .select()
    .from(items)
    .where(and(...conditions))
    .orderBy(desc(items.createdAt), desc(items.id))
    .limit(query.limit + 1)
    .all();
  const hasMore = rows.length > query.limit;
  return { items: rows.slice(0, query.limit).reverse().map(fromRow), hasMore };
}

export function itemsRepo(db: Db): ItemsRepo {
  return {
    get(id) {
      const row = db.select().from(items).where(eq(items.id, id)).get();
      return row ? fromRow(row) : null;
    },
    insert(item) {
      db.insert(items).values(toRow(item)).run();
    },
    update(item) {
      const { id, ...rest } = toRow(item);
      db.update(items).set(rest).where(eq(items.id, id)).run();
    },
    history(botId, query) {
      return pageOf(db, and(eq(items.botId, botId), isNull(items.groupId)) as SQL, query);
    },
    groupHistory(groupId, query) {
      return pageOf(db, eq(items.groupId, groupId), query);
    },
    deleteForGroup(groupId) {
      return db.delete(items).where(eq(items.groupId, groupId)).returning({ id: items.id }).all()
        .length;
    },
    listForRun(runId) {
      return db
        .select()
        .from(items)
        .where(eq(items.runId, runId))
        .orderBy(asc(items.createdAt), asc(items.id))
        .all()
        .map(fromRow);
    },
    listStreaming() {
      return db
        .select()
        .from(items)
        .where(eq(items.streaming, true))
        .orderBy(asc(items.createdAt), asc(items.id))
        .all()
        .map(fromRow);
    },
    latestCreatedAt(botId) {
      const row = db
        .select({ at: sql<number | null>`max(${items.createdAt})` })
        .from(items)
        .where(eq(items.botId, botId))
        .get();
      return row?.at == null ? null : toIso(row.at);
    },
    deleteForBot(botId, upTo) {
      const gone = db
        .delete(items)
        .where(and(eq(items.botId, botId), isNull(items.groupId), lte(items.createdAt, toMs(upTo))))
        .returning({ id: items.id })
        .all();
      return gone.length;
    },
  };
}

import type { ShareGrantRecord, ShareGrantsRepo } from "@kivobot/core/ports";
import { desc, eq, or } from "drizzle-orm";
import { toIso, toMs } from "../convert";
import type { Db } from "../db";
import { shareGrants } from "../schema";

type Row = typeof shareGrants.$inferSelect;

function toRow(g: ShareGrantRecord): Row {
  return {
    ...g,
    expiresAt: toMs(g.expiresAt),
    createdAt: toMs(g.createdAt),
    endedAt: toMs(g.endedAt),
  };
}

function fromRow(r: Row): ShareGrantRecord {
  return {
    ...r,
    reason: r.reason as ShareGrantRecord["reason"],
    expiresAt: toIso(r.expiresAt),
    createdAt: toIso(r.createdAt),
    endedAt: toIso(r.endedAt),
  };
}

export function shareGrantsRepo(db: Db): ShareGrantsRepo {
  return {
    get(id) {
      const row = db.select().from(shareGrants).where(eq(shareGrants.id, id)).get();
      return row ? fromRow(row) : null;
    },
    listForBot(botId) {
      return db
        .select()
        .from(shareGrants)
        .where(or(eq(shareGrants.readerBotId, botId), eq(shareGrants.sourceBotId, botId)))
        .orderBy(desc(shareGrants.createdAt), desc(shareGrants.id))
        .all()
        .map(fromRow);
    },
    insert(grant) {
      db.insert(shareGrants).values(toRow(grant)).run();
    },
    update(grant) {
      const { id, ...rest } = toRow(grant);
      db.update(shareGrants).set(rest).where(eq(shareGrants.id, id)).run();
    },
  };
}

import type { TeamMessageRecord, TeamMessagesRepo } from "@kivobot/core/ports";
import { asc, count, desc, eq, or } from "drizzle-orm";
import { toIso, toMs } from "../convert";
import type { Db } from "../db";
import { teamMessages } from "../schema";

type Row = typeof teamMessages.$inferSelect;

function toRow(m: TeamMessageRecord): Row {
  return {
    ...m,
    askedAt: toMs(m.askedAt),
    answeredAt: toMs(m.answeredAt),
  };
}

function fromRow(r: Row): TeamMessageRecord {
  return {
    ...r,
    status: r.status as TeamMessageRecord["status"],
    askedAt: toIso(r.askedAt),
    answeredAt: toIso(r.answeredAt),
  };
}

export function teamMessagesRepo(db: Db): TeamMessagesRepo {
  return {
    get(id) {
      const row = db.select().from(teamMessages).where(eq(teamMessages.id, id)).get();
      return row ? fromRow(row) : null;
    },
    insert(message) {
      db.insert(teamMessages).values(toRow(message)).run();
    },
    update(message) {
      const { id, ...rest } = toRow(message);
      db.update(teamMessages).set(rest).where(eq(teamMessages.id, id)).run();
    },
    listForBot(botId, limit) {
      return db
        .select()
        .from(teamMessages)
        .where(or(eq(teamMessages.fromBotId, botId), eq(teamMessages.toBotId, botId)))
        .orderBy(desc(teamMessages.askedAt), desc(teamMessages.id))
        .limit(limit)
        .all()
        .map(fromRow);
    },
    listByStatus(status) {
      return db
        .select()
        .from(teamMessages)
        .where(eq(teamMessages.status, status))
        .orderBy(asc(teamMessages.askedAt), asc(teamMessages.id))
        .all()
        .map(fromRow);
    },
    countFromRun(runId) {
      const row = db
        .select({ n: count() })
        .from(teamMessages)
        .where(eq(teamMessages.fromRunId, runId))
        .get();
      return row?.n ?? 0;
    },
  };
}

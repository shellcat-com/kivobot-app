import type { SessionRecord, SessionsRepo } from "@kivobot/core/ports";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { toIso, toMs } from "../convert";
import type { Db } from "../db";
import { sessions } from "../schema";

type Row = typeof sessions.$inferSelect;

function toRow(s: SessionRecord): Row {
  return {
    id: s.id,
    botId: s.botId,
    connectionId: s.connectionId,
    workspacePath: s.workspacePath,
    engineSessionId: s.engineSessionId,
    scope: s.scope,
    parentRunId: s.parentRunId,
    startedAt: toMs(s.startedAt),
    endedAt: toMs(s.endedAt),
    endReason: s.endReason,
  };
}

function fromRow(r: Row): SessionRecord {
  return {
    id: r.id,
    botId: r.botId,
    connectionId: r.connectionId,
    workspacePath: r.workspacePath,
    engineSessionId: r.engineSessionId,
    scope: r.scope as SessionRecord["scope"],
    parentRunId: r.parentRunId,
    startedAt: toIso(r.startedAt),
    endedAt: toIso(r.endedAt),
    endReason: r.endReason,
  };
}

export function sessionsRepo(db: Db): SessionsRepo {
  return {
    get(id) {
      const row = db.select().from(sessions).where(eq(sessions.id, id)).get();
      return row ? fromRow(row) : null;
    },
    current(botId, scope) {
      const row = db
        .select()
        .from(sessions)
        .where(and(eq(sessions.botId, botId), eq(sessions.scope, scope), isNull(sessions.endedAt)))
        .orderBy(desc(sessions.startedAt), desc(sessions.id))
        .get();
      return row ? fromRow(row) : null;
    },
    insert(session) {
      db.insert(sessions).values(toRow(session)).run();
    },
    setEngineSessionId(id, engineSessionId) {
      db.update(sessions).set({ engineSessionId }).where(eq(sessions.id, id)).run();
    },
    end(id, at, reason) {
      db.update(sessions)
        .set({ endedAt: toMs(at), endReason: reason })
        .where(eq(sessions.id, id))
        .run();
    },
    listOpen() {
      return db
        .select()
        .from(sessions)
        .where(isNull(sessions.endedAt))
        .orderBy(asc(sessions.startedAt))
        .all()
        .map(fromRow);
    },
  };
}

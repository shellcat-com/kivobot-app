import type { RunRecord, RunsRepo } from "@kivobot/core/ports";
import { and, asc, desc, eq, gte, inArray } from "drizzle-orm";
import { fromJsonOrNull, toIso, toJsonOrNull, toMs } from "../convert";
import type { Db } from "../db";
import { runs } from "../schema";

type Row = typeof runs.$inferSelect;

function toRow(r: RunRecord): Row {
  return {
    id: r.id,
    botId: r.botId,
    sessionId: r.sessionId,
    trigger: r.trigger,
    triggerRef: r.triggerRef,
    status: r.status,
    model: r.model,
    effort: r.effort,
    permissionMode: r.permissionMode,
    error: toJsonOrNull(r.error),
    usage: toJsonOrNull(r.usage),
    queuedAt: toMs(r.queuedAt),
    startedAt: toMs(r.startedAt),
    endedAt: toMs(r.endedAt),
    parentRunId: r.parentRunId,
    helper: toJsonOrNull(r.helper),
    request: r.request,
    connectionId: r.connectionId,
    priority: r.priority,
    attempt: r.attempt,
    clientId: r.clientId,
    groupId: r.groupId ?? null,
  };
}

function fromRow(r: Row): RunRecord {
  return {
    id: r.id,
    botId: r.botId,
    sessionId: r.sessionId,
    trigger: r.trigger as RunRecord["trigger"],
    triggerRef: r.triggerRef,
    status: r.status as RunRecord["status"],
    model: r.model,
    effort: r.effort,
    permissionMode: r.permissionMode as RunRecord["permissionMode"],
    error: fromJsonOrNull(r.error),
    usage: fromJsonOrNull(r.usage),
    queuedAt: toIso(r.queuedAt),
    startedAt: toIso(r.startedAt),
    endedAt: toIso(r.endedAt),
    parentRunId: r.parentRunId,
    helper: fromJsonOrNull(r.helper),
    request: r.request,
    connectionId: r.connectionId,
    priority: r.priority,
    attempt: r.attempt,
    clientId: r.clientId,
    // Left out of a run of a bot's own chat, as before T41.
    ...(r.groupId === null ? {} : { groupId: r.groupId }),
  };
}

export function runsRepo(db: Db): RunsRepo {
  return {
    get(id) {
      const row = db.select().from(runs).where(eq(runs.id, id)).get();
      return row ? fromRow(row) : null;
    },
    insert(run) {
      db.insert(runs).values(toRow(run)).run();
    },
    update(run) {
      const { id, ...rest } = toRow(run);
      db.update(runs).set(rest).where(eq(runs.id, id)).run();
    },
    listByStatus(statuses) {
      if (statuses.length === 0) return [];
      return db
        .select()
        .from(runs)
        .where(inArray(runs.status, [...statuses]))
        .orderBy(asc(runs.queuedAt), asc(runs.id))
        .all()
        .map(fromRow);
    },
    listQueued(botId) {
      return db
        .select()
        .from(runs)
        .where(and(eq(runs.botId, botId), eq(runs.status, "queued")))
        .orderBy(desc(runs.priority), asc(runs.queuedAt), asc(runs.id))
        .all()
        .map(fromRow);
    },
    listRecent(query) {
      const where = query.since === undefined ? undefined : gte(runs.queuedAt, toMs(query.since));
      return db
        .select()
        .from(runs)
        .where(where)
        .orderBy(desc(runs.queuedAt), desc(runs.id))
        .limit(query.limit)
        .all()
        .map(fromRow);
    },
    findByClientId(botId, clientId) {
      const row = db
        .select()
        .from(runs)
        .where(and(eq(runs.botId, botId), eq(runs.clientId, clientId)))
        .get();
      return row ? fromRow(row) : null;
    },
    listChildren(parentRunId) {
      return db
        .select()
        .from(runs)
        .where(eq(runs.parentRunId, parentRunId))
        .orderBy(asc(runs.queuedAt), asc(runs.id))
        .all()
        .map(fromRow);
    },
  };
}

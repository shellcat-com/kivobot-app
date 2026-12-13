import type { RoutineRecord, RoutinesRepo } from "@kivobot/core/ports";
import { asc, eq } from "drizzle-orm";
import { fromJson, toIso, toJson, toMs } from "../convert";
import type { Db } from "../db";
import { routines } from "../schema";

type Row = typeof routines.$inferSelect;

function toRow(r: RoutineRecord): Row {
  return {
    id: r.id,
    botId: r.botId,
    name: r.name,
    instruction: r.instruction,
    schedule: toJson(r.schedule),
    scheduleText: r.scheduleText,
    enabled: r.enabled,
    missedPolicy: r.missedPolicy,
    nextRunAt: toMs(r.nextRunAt),
    lastRunAt: toMs(r.lastRunAt),
    lastRunStatus: r.lastRunStatus,
    createdAt: toMs(r.createdAt),
    updatedAt: toMs(r.updatedAt),
  };
}

function fromRow(r: Row): RoutineRecord {
  return {
    id: r.id,
    botId: r.botId,
    name: r.name,
    instruction: r.instruction,
    schedule: fromJson(r.schedule),
    scheduleText: r.scheduleText,
    enabled: r.enabled,
    missedPolicy: r.missedPolicy as RoutineRecord["missedPolicy"],
    nextRunAt: toIso(r.nextRunAt),
    lastRunAt: toIso(r.lastRunAt),
    lastRunStatus: r.lastRunStatus as RoutineRecord["lastRunStatus"],
    createdAt: toIso(r.createdAt),
    updatedAt: toIso(r.updatedAt),
  };
}

export function routinesRepo(db: Db): RoutinesRepo {
  return {
    list(botId) {
      return db
        .select()
        .from(routines)
        .where(eq(routines.botId, botId))
        .orderBy(asc(routines.createdAt), asc(routines.id))
        .all()
        .map(fromRow);
    },
    listAll() {
      return db
        .select()
        .from(routines)
        .orderBy(asc(routines.createdAt), asc(routines.id))
        .all()
        .map(fromRow);
    },
    get(id) {
      const row = db.select().from(routines).where(eq(routines.id, id)).get();
      return row ? fromRow(row) : null;
    },
    insert(routine) {
      db.insert(routines).values(toRow(routine)).run();
    },
    update(routine) {
      const { id, ...rest } = toRow(routine);
      db.update(routines).set(rest).where(eq(routines.id, id)).run();
    },
    delete(id) {
      db.delete(routines).where(eq(routines.id, id)).run();
    },
  };
}

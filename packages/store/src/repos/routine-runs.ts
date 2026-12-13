import type { RoutineRun } from "@kivobot/contracts";
import type { RoutineRunsRepo } from "@kivobot/core/ports";
import { desc, eq } from "drizzle-orm";
import { toIso, toMs } from "../convert";
import type { Db } from "../db";
import { routineRuns } from "../schema";

type Row = typeof routineRuns.$inferSelect;

function toRow(r: RoutineRun): Row {
  return {
    id: r.id,
    routineId: r.routineId,
    runId: r.runId,
    status: r.status,
    firedAt: toMs(r.firedAt),
    endedAt: toMs(r.endedAt),
    note: r.note,
  };
}

function fromRow(r: Row): RoutineRun {
  return {
    id: r.id,
    routineId: r.routineId,
    runId: r.runId,
    status: r.status as RoutineRun["status"],
    firedAt: toIso(r.firedAt),
    endedAt: toIso(r.endedAt),
    note: r.note,
  };
}

export function routineRunsRepo(db: Db): RoutineRunsRepo {
  return {
    list(routineId, limit) {
      return db
        .select()
        .from(routineRuns)
        .where(eq(routineRuns.routineId, routineId))
        .orderBy(desc(routineRuns.firedAt), desc(routineRuns.id))
        .limit(limit)
        .all()
        .map(fromRow);
    },
    get(id) {
      const row = db.select().from(routineRuns).where(eq(routineRuns.id, id)).get();
      return row ? fromRow(row) : null;
    },
    insert(run) {
      db.insert(routineRuns).values(toRow(run)).run();
    },
    update(run) {
      const { id, ...rest } = toRow(run);
      db.update(routineRuns).set(rest).where(eq(routineRuns.id, id)).run();
    },
  };
}

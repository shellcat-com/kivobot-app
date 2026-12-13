import type { EngineProcessesRepo, EngineProcessRecord } from "@kivobot/core/ports";
import { asc, eq } from "drizzle-orm";
import { toIso, toMs } from "../convert";
import type { Db } from "../db";
import { engineProcesses } from "../schema";

type Row = typeof engineProcesses.$inferSelect;

function fromRow(r: Row): EngineProcessRecord {
  return { ...r, startedAt: toIso(r.startedAt) };
}

export function engineProcessesRepo(db: Db): EngineProcessesRepo {
  return {
    list() {
      return db
        .select()
        .from(engineProcesses)
        .orderBy(asc(engineProcesses.startedAt))
        .all()
        .map(fromRow);
    },
    insert(process) {
      db.insert(engineProcesses)
        .values({ ...process, startedAt: toMs(process.startedAt) })
        .run();
    },
    delete(id) {
      db.delete(engineProcesses).where(eq(engineProcesses.id, id)).run();
    },
  };
}

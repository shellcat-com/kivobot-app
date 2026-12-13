import type { AppToolLevelRecord, AppToolLevelsRepo } from "@kivobot/core/ports";
import { and, asc, eq } from "drizzle-orm";
import { toIso, toMs } from "../convert";
import type { Db } from "../db";
import { appToolLevels } from "../schema";

type Row = typeof appToolLevels.$inferSelect;

function fromRow(r: Row): AppToolLevelRecord {
  return {
    ...r,
    level: r.level as AppToolLevelRecord["level"],
    effect: r.effect as AppToolLevelRecord["effect"],
    updatedAt: toIso(r.updatedAt),
  };
}

export function appToolLevelsRepo(db: Db): AppToolLevelsRepo {
  return {
    list(appId) {
      return db
        .select()
        .from(appToolLevels)
        .where(eq(appToolLevels.appId, appId))
        .orderBy(asc(appToolLevels.tool))
        .all()
        .map(fromRow);
    },
    upsert(level) {
      const row = { ...level, updatedAt: toMs(level.updatedAt) };
      db.insert(appToolLevels)
        .values(row)
        .onConflictDoUpdate({ target: [appToolLevels.appId, appToolLevels.tool], set: row })
        .run();
    },
    delete(appId, tool) {
      db.delete(appToolLevels)
        .where(and(eq(appToolLevels.appId, appId), eq(appToolLevels.tool, tool)))
        .run();
    },
  };
}

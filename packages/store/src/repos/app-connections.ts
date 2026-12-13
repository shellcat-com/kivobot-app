import type { AppConnectionRecord, AppConnectionsRepo } from "@kivobot/core/ports";
import { asc, eq } from "drizzle-orm";
import { fromJson, toIso, toJson, toMs } from "../convert";
import type { Db } from "../db";
import { appConnections } from "../schema";

type Row = typeof appConnections.$inferSelect;

function toRow(a: AppConnectionRecord): Row {
  return {
    ...a,
    connectedAt: toMs(a.connectedAt),
    meta: toJson(a.meta),
    createdAt: toMs(a.createdAt),
    updatedAt: toMs(a.updatedAt),
  };
}

function fromRow(r: Row): AppConnectionRecord {
  return {
    ...r,
    kind: r.kind as AppConnectionRecord["kind"],
    state: r.state as AppConnectionRecord["state"],
    connectedAt: toIso(r.connectedAt),
    meta: fromJson(r.meta),
    createdAt: toIso(r.createdAt),
    updatedAt: toIso(r.updatedAt),
  };
}

export function appConnectionsRepo(db: Db): AppConnectionsRepo {
  return {
    list() {
      return db.select().from(appConnections).orderBy(asc(appConnections.appId)).all().map(fromRow);
    },
    get(appId) {
      const row = db.select().from(appConnections).where(eq(appConnections.appId, appId)).get();
      return row ? fromRow(row) : null;
    },
    upsert(app) {
      const row = toRow(app);
      db.insert(appConnections)
        .values(row)
        .onConflictDoUpdate({ target: appConnections.appId, set: row })
        .run();
    },
    delete(appId) {
      db.delete(appConnections).where(eq(appConnections.appId, appId)).run();
    },
  };
}

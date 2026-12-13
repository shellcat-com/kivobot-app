import type { Connection } from "@kivobot/contracts";
import type { ConnectionsRepo, ModelPrefs } from "@kivobot/core/ports";
import { asc, eq } from "drizzle-orm";
import { fromJson, toIso, toJson, toMs } from "../convert";
import type { Db } from "../db";
import { connections } from "../schema";

type Row = typeof connections.$inferSelect;

function toRow(c: Connection): Omit<Row, "modelPrefs"> {
  return {
    id: c.id,
    kind: c.kind,
    preset: c.preset,
    label: c.label,
    enabled: c.enabled,
    displayName: c.displayName,
    binaryPathOverride: c.binaryPathOverride,
    binaryPath: c.binaryPath,
    version: c.version,
    state: c.state,
    signInMethod: c.signInMethod,
    planLabel: c.planLabel,
    billing: c.billing,
    capabilities: toJson(c.capabilities),
    lastCheckedAt: toMs(c.lastCheckedAt),
    error: c.error,
  };
}

function fromRow(r: Row): Connection {
  return {
    id: r.id,
    kind: r.kind as Connection["kind"],
    preset: r.preset,
    label: r.label,
    enabled: r.enabled,
    displayName: r.displayName,
    binaryPathOverride: r.binaryPathOverride,
    binaryPath: r.binaryPath,
    version: r.version,
    state: r.state as Connection["state"],
    signInMethod: r.signInMethod,
    planLabel: r.planLabel,
    billing: r.billing as Connection["billing"],
    capabilities: fromJson(r.capabilities),
    lastCheckedAt: toIso(r.lastCheckedAt),
    error: r.error,
  };
}

export function connectionsRepo(db: Db): ConnectionsRepo {
  return {
    list() {
      return db.select().from(connections).orderBy(asc(connections.id)).all().map(fromRow);
    },
    get(id) {
      const row = db.select().from(connections).where(eq(connections.id, id)).get();
      return row ? fromRow(row) : null;
    },
    upsert(connection) {
      const row = toRow(connection);
      db.insert(connections)
        .values(row)
        .onConflictDoUpdate({ target: connections.id, set: row })
        .run();
    },
    remove(id) {
      db.delete(connections).where(eq(connections.id, id)).run();
    },
    getModelPrefs(id) {
      const row = db
        .select({ modelPrefs: connections.modelPrefs })
        .from(connections)
        .where(eq(connections.id, id))
        .get();
      return row ? fromJson<ModelPrefs>(row.modelPrefs) : {};
    },
    setModelPrefs(id, prefs) {
      db.update(connections)
        .set({ modelPrefs: toJson(prefs) })
        .where(eq(connections.id, id))
        .run();
    },
  };
}

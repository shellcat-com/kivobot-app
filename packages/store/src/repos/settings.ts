import type { Settings } from "@kivobot/contracts";
import type { SettingsRepo } from "@kivobot/core/ports";
import { eq } from "drizzle-orm";
import { fromJson, toJson } from "../convert";
import type { Db } from "../db";
import { settings } from "../schema";

export function settingsRepo(db: Db): SettingsRepo {
  return {
    get() {
      const row = db.select().from(settings).where(eq(settings.id, 1)).get();
      return row ? fromJson<Settings>(row.data) : null;
    },
    put(value) {
      const row = { id: 1, data: toJson(value), updatedAt: Date.now() };
      db.insert(settings)
        .values(row)
        .onConflictDoUpdate({
          target: settings.id,
          set: { data: row.data, updatedAt: row.updatedAt },
        })
        .run();
    },
  };
}

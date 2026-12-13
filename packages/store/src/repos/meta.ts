import type { MetaRepo } from "@kivobot/core/ports";
import { eq } from "drizzle-orm";
import type { Db } from "../db";
import { meta } from "../schema";

export function metaRepo(db: Db): MetaRepo {
  return {
    get(key) {
      return db.select().from(meta).where(eq(meta.key, key)).get()?.value ?? null;
    },
    set(key, value) {
      db.insert(meta)
        .values({ key, value })
        .onConflictDoUpdate({ target: meta.key, set: { value } })
        .run();
    },
    delete(key) {
      db.delete(meta).where(eq(meta.key, key)).run();
    },
  };
}

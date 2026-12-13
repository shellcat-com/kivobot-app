import type { AuditLogRepo } from "@kivobot/core/ports";
import { desc } from "drizzle-orm";
import { fromJson, toIso, toJson, toMs } from "../convert";
import type { Db } from "../db";
import { auditLog } from "../schema";

export function auditLogRepo(db: Db): AuditLogRepo {
  return {
    append(entry) {
      const row = db
        .insert(auditLog)
        .values({
          at: toMs(entry.at),
          action: entry.action,
          botId: entry.botId,
          detail: toJson(entry.detail),
        })
        .returning({ id: auditLog.id })
        .get();
      return row.id;
    },
    list(limit) {
      return db
        .select()
        .from(auditLog)
        .orderBy(desc(auditLog.at), desc(auditLog.id))
        .limit(limit)
        .all()
        .map((r) => ({
          id: r.id,
          at: toIso(r.at),
          action: r.action,
          botId: r.botId,
          detail: fromJson<Record<string, unknown>>(r.detail),
        }));
    },
  };
}

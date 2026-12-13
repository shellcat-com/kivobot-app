import type { PermissionRuleRecord, PermissionRulesRepo } from "@kivobot/core/ports";
import { asc, eq } from "drizzle-orm";
import { toIso, toMs } from "../convert";
import type { Db } from "../db";
import { permissionRules } from "../schema";

type Row = typeof permissionRules.$inferSelect;

function fromRow(r: Row): PermissionRuleRecord {
  return {
    id: r.id,
    botId: r.botId,
    effect: r.effect as PermissionRuleRecord["effect"],
    toolKind: r.toolKind as PermissionRuleRecord["toolKind"],
    prefix: r.prefix,
    scope: r.scope as PermissionRuleRecord["scope"],
    sessionId: r.sessionId,
    createdAt: toIso(r.createdAt),
  };
}

export function permissionRulesRepo(db: Db): PermissionRulesRepo {
  return {
    list(botId) {
      return db
        .select()
        .from(permissionRules)
        .where(eq(permissionRules.botId, botId))
        .orderBy(asc(permissionRules.createdAt), asc(permissionRules.id))
        .all()
        .map(fromRow);
    },
    get(id) {
      const row = db.select().from(permissionRules).where(eq(permissionRules.id, id)).get();
      return row ? fromRow(row) : null;
    },
    insert(rule) {
      db.insert(permissionRules)
        .values({ ...rule, createdAt: toMs(rule.createdAt) })
        .run();
    },
    delete(id) {
      db.delete(permissionRules).where(eq(permissionRules.id, id)).run();
    },
  };
}

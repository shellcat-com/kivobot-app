import type { ApprovalOrigin } from "@kivobot/contracts";
import type { ApprovalRecord, ApprovalsRepo } from "@kivobot/core/ports";
import { asc, eq, inArray } from "drizzle-orm";
import { toIso, toMs } from "../convert";
import type { Db } from "../db";
import { approvals } from "../schema";

type Row = typeof approvals.$inferSelect;

function toRow(a: ApprovalRecord): Row {
  return {
    id: a.id,
    botId: a.botId,
    runId: a.runId,
    itemId: a.itemId,
    toolKind: a.toolKind,
    title: a.title,
    detail: a.detail,
    warning: a.warning,
    status: a.status,
    canAlwaysAllow: a.canAlwaysAllow,
    expiresAt: toMs(a.expiresAt),
    decidedAt: toMs(a.decidedAt),
    helperLabel: a.helperLabel,
    requestId: a.requestId,
    callId: a.callId,
    decision: a.decision,
    createdAt: toMs(a.createdAt),
    groupId: a.groupId ?? null,
    origin: a.origin ?? "engine",
  };
}

function fromRow(r: Row): ApprovalRecord {
  return {
    id: r.id,
    botId: r.botId,
    runId: r.runId,
    itemId: r.itemId,
    toolKind: r.toolKind as ApprovalRecord["toolKind"],
    title: r.title,
    detail: r.detail,
    warning: r.warning,
    status: r.status as ApprovalRecord["status"],
    canAlwaysAllow: r.canAlwaysAllow,
    expiresAt: toIso(r.expiresAt),
    decidedAt: toIso(r.decidedAt),
    helperLabel: r.helperLabel,
    requestId: r.requestId,
    callId: r.callId,
    decision: r.decision as ApprovalRecord["decision"],
    createdAt: toIso(r.createdAt),
    ...(r.groupId === null ? {} : { groupId: r.groupId }),
    origin: r.origin as ApprovalOrigin,
  };
}

export function approvalsRepo(db: Db): ApprovalsRepo {
  return {
    get(id) {
      const row = db.select().from(approvals).where(eq(approvals.id, id)).get();
      return row ? fromRow(row) : null;
    },
    insert(approval) {
      db.insert(approvals).values(toRow(approval)).run();
    },
    update(approval) {
      const { id, ...rest } = toRow(approval);
      db.update(approvals).set(rest).where(eq(approvals.id, id)).run();
    },
    listByStatus(statuses) {
      if (statuses.length === 0) return [];
      return db
        .select()
        .from(approvals)
        .where(inArray(approvals.status, [...statuses]))
        .orderBy(asc(approvals.createdAt), asc(approvals.id))
        .all()
        .map(fromRow);
    },
    listForRun(runId) {
      return db
        .select()
        .from(approvals)
        .where(eq(approvals.runId, runId))
        .orderBy(asc(approvals.createdAt), asc(approvals.id))
        .all()
        .map(fromRow);
    },
  };
}

import type { WorkflowRun } from "@kivobot/contracts";
import type { WorkflowRunsRepo } from "@kivobot/core/ports";
import { and, asc, desc, eq, inArray, isNotNull } from "drizzle-orm";
import { fromJson, toIso, toJson, toMs } from "../convert";
import type { Db } from "../db";
import { workflowRuns } from "../schema";

// Workflow runs (M2, T43). Each step's state is stored whole, as JSON.

type Row = typeof workflowRuns.$inferSelect;

function toRow(r: WorkflowRun): Row {
  return {
    id: r.id,
    workflowId: r.workflowId,
    workflowName: r.workflowName,
    trigger: r.trigger,
    status: r.status,
    current: r.current,
    steps: toJson(r.steps),
    startedAt: toMs(r.startedAt),
    endedAt: toMs(r.endedAt),
    error: r.error,
  };
}

function fromRow(r: Row): WorkflowRun {
  return {
    id: r.id,
    workflowId: r.workflowId,
    workflowName: r.workflowName,
    trigger: r.trigger as WorkflowRun["trigger"],
    status: r.status as WorkflowRun["status"],
    current: r.current,
    steps: fromJson<WorkflowRun["steps"]>(r.steps),
    startedAt: toIso(r.startedAt),
    endedAt: toIso(r.endedAt),
    error: r.error,
  };
}

export function workflowRunsRepo(db: Db): WorkflowRunsRepo {
  return {
    get(id) {
      const row = db.select().from(workflowRuns).where(eq(workflowRuns.id, id)).get();
      return row ? fromRow(row) : null;
    },
    insert(run) {
      db.insert(workflowRuns).values(toRow(run)).run();
    },
    update(run) {
      const { id, ...rest } = toRow(run);
      db.update(workflowRuns).set(rest).where(eq(workflowRuns.id, id)).run();
    },
    list({ workflowId, limit }) {
      return db
        .select()
        .from(workflowRuns)
        .where(workflowId === undefined ? undefined : eq(workflowRuns.workflowId, workflowId))
        .orderBy(desc(workflowRuns.startedAt), desc(workflowRuns.id))
        .limit(limit)
        .all()
        .map(fromRow);
    },
    listByStatus(statuses) {
      if (statuses.length === 0) return [];
      return db
        .select()
        .from(workflowRuns)
        .where(inArray(workflowRuns.status, [...statuses]))
        .orderBy(asc(workflowRuns.startedAt), asc(workflowRuns.id))
        .all()
        .map(fromRow);
    },
    trim(workflowId, keep) {
      const ended = db
        .select({ id: workflowRuns.id })
        .from(workflowRuns)
        .where(and(eq(workflowRuns.workflowId, workflowId), isNotNull(workflowRuns.endedAt)))
        .orderBy(desc(workflowRuns.startedAt), desc(workflowRuns.id))
        .all();
      const drop = ended.slice(keep).map((r) => r.id);
      if (drop.length === 0) return 0;
      db.delete(workflowRuns).where(inArray(workflowRuns.id, drop)).run();
      return drop.length;
    },
  };
}

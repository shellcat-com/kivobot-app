import type { Workflow } from "@kivobot/contracts";
import type { WorkflowsRepo } from "@kivobot/core/ports";
import { asc, eq } from "drizzle-orm";
import { fromJson, toIso, toJson, toMs } from "../convert";
import type { Db } from "../db";
import { workflows } from "../schema";

// Saved workflows (M2, T43). The steps are stored whole, as JSON.

type Row = typeof workflows.$inferSelect;

function toRow(w: Workflow): Row {
  return {
    id: w.id,
    name: w.name,
    description: w.description,
    steps: toJson(w.steps),
    routineId: w.routineId,
    createdAt: toMs(w.createdAt),
    updatedAt: toMs(w.updatedAt),
    lastRunAt: toMs(w.lastRunAt),
  };
}

function fromRow(r: Row): Workflow {
  return {
    id: r.id,
    name: r.name,
    description: r.description,
    steps: fromJson<Workflow["steps"]>(r.steps),
    routineId: r.routineId,
    createdAt: toIso(r.createdAt),
    updatedAt: toIso(r.updatedAt),
    lastRunAt: toIso(r.lastRunAt),
  };
}

export function workflowsRepo(db: Db): WorkflowsRepo {
  return {
    list() {
      return db
        .select()
        .from(workflows)
        .orderBy(asc(workflows.name), asc(workflows.id))
        .all()
        .map(fromRow);
    },
    get(id) {
      const row = db.select().from(workflows).where(eq(workflows.id, id)).get();
      return row ? fromRow(row) : null;
    },
    insert(workflow) {
      db.insert(workflows).values(toRow(workflow)).run();
    },
    update(workflow) {
      const { id, ...rest } = toRow(workflow);
      db.update(workflows).set(rest).where(eq(workflows.id, id)).run();
    },
    delete(id) {
      db.delete(workflows).where(eq(workflows.id, id)).run();
    },
  };
}

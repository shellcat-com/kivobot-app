import type { Workflow, WorkflowRun } from "@kivobot/contracts";
import { useCallback, useEffect } from "react";
import { create } from "zustand";
import { onLive } from "../../client/live";
import { call } from "../../client/rpc";
import { useConnectionStatus } from "../../hooks";

// Workflows and their recent runs (M2, T43). Read with `workflows.list` and `workflows.runs`,
// then kept current by the `workflow.updated` and `workflow.run` live events. A page that
// reconnects reads both again.

const RUNS_SHOWN = 10;

interface WorkflowsState {
  workflows: Workflow[] | null;
  runs: WorkflowRun[] | null;
  error: string | null;
}

export const useWorkflowsStore = create<WorkflowsState>()(() => ({
  workflows: null,
  runs: null,
  error: null,
}));

const byName = (a: Workflow, b: Workflow) =>
  a.name.localeCompare(b.name) || a.id.localeCompare(b.id);
const newestFirst = (a: WorkflowRun, b: WorkflowRun) =>
  b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id);

export function reloadWorkflows(): Promise<void> {
  return Promise.all([
    call("workflows.list", {}),
    call("workflows.runs", { limit: RUNS_SHOWN }),
  ]).then(
    ([w, r]) => useWorkflowsStore.setState({ workflows: w.workflows, runs: r.runs, error: null }),
    (e: unknown) =>
      useWorkflowsStore.setState({ error: e instanceof Error ? e.message : String(e) }),
  );
}

let following = false;

/** Applies the live events to the store. Started once, by register.ts. */
export function followWorkflows(): () => void {
  if (following) return () => {};
  following = true;
  const off = onLive((event) => {
    if (event.type === "workflow.updated") {
      useWorkflowsStore.setState((s) => {
        if (s.workflows === null) return s;
        const rest = s.workflows.filter((w) => w.id !== event.workflowId);
        const workflows = event.workflow ? [...rest, event.workflow].sort(byName) : rest;
        const runs = event.workflow
          ? s.runs
          : (s.runs?.filter((r) => r.workflowId !== event.workflowId) ?? null);
        return { workflows, runs };
      });
    } else if (event.type === "workflow.run") {
      useWorkflowsStore.setState((s) => {
        if (s.runs === null) return s;
        const rest = s.runs.filter((r) => r.id !== event.run.id);
        return { runs: [event.run, ...rest].sort(newestFirst).slice(0, RUNS_SHOWN) };
      });
    }
  });
  return () => {
    following = false;
    off();
  };
}

export function useWorkflows(): WorkflowsState & { reload: () => void } {
  const state = useWorkflowsStore();
  const { connection } = useConnectionStatus();
  const reload = useCallback(() => void reloadWorkflows(), []);
  useEffect(() => {
    if (connection === "open") reload();
  }, [connection, reload]);
  return { ...state, reload };
}

/** The open run of a workflow, if one is running or waiting for a review. */
export function openRunOf(runs: WorkflowRun[] | null, workflowId: string): WorkflowRun | null {
  return (
    runs?.find(
      (r) =>
        r.workflowId === workflowId && (r.status === "running" || r.status === "waiting_review"),
    ) ?? null
  );
}

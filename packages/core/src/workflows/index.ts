// @kivobot/core/workflows: saved multi-bot jobs with a review step (M2, T43). See service.ts.
//
// The daemon calls `workflowsOf(runtime).start()` after `routinesOf(runtime).start()` and
// `.stop()` when it shuts down. The RPC handlers reach the same service through `workflowsOf`.

import type { Runtime } from "../runtime";
import { routinesOf } from "../scheduler";
import { WorkflowService } from "./service";

export {
  capOutput,
  MAX_SEND_BACKS,
  routineNameOf,
  unfenced,
  type WorkflowDraft,
  WorkflowService,
  type WorkflowServiceDeps,
} from "./service";

export interface Workflows {
  service: WorkflowService;
  /** Follows the step runs, adds the context lines and the routine launcher, and recovers. */
  start(): void;
  stop(): void;
}

const made = new WeakMap<Runtime, Workflows>();

/** The workflow service of a runtime. The same one every time. */
export function workflowsOf(runtime: Runtime): Workflows {
  const existing = made.get(runtime);
  if (existing) return existing;
  const { store, hub, clock, orchestrator, log } = runtime;
  const service = new WorkflowService({
    store,
    hub,
    clock,
    orchestrator,
    routines: routinesOf(runtime),
    log,
  });
  const workflows: Workflows = {
    service,
    start: () => service.start(),
    stop() {
      service.close();
      made.delete(runtime);
    },
  };
  made.set(runtime, workflows);
  return workflows;
}

import type { Runtime } from "@kivobot/core";
import { CheckpointService, type CheckpointServiceOptions } from "./service";

// Undo for files (M2, T39). The daemon makes one `CheckpointService` at start, before
// `runtime.start()`, and attaches it to the runtime, so the RPC handlers reach the same one.

const services = new WeakMap<Runtime, CheckpointService>();

export function attachCheckpoints(options: CheckpointServiceOptions): CheckpointService {
  const service = new CheckpointService(options);
  services.set(options.runtime, service);
  service.start();
  return service;
}

export function checkpointsOf(runtime: Runtime): CheckpointService | null {
  return services.get(runtime) ?? null;
}

export { CheckpointGit, parseRawDiff, type TreeChange } from "./git";
export {
  type CheckpointLimits,
  type CheckpointRecord,
  CheckpointService,
  type CheckpointServiceOptions,
} from "./service";

// @kivobot/core/shares: share grants (master plan 4.18). `sharesOf(runtime)` gives the one
// service of a runtime, with the mention line added to each turn's context.
//
// The daemon calls `sharesOf(runtime)` before `runtime.start()`, then `.start()` after it,
// which ends grants whose time passed while it was off and arms a timer for the rest.

import type { Runtime } from "../runtime";
import { ShareService } from "./service";

export {
  HANDOFF_GRANT_MS,
  MENTION_GRANT_MS,
  ShareService,
  type ShareServiceDeps,
  toGrant,
} from "./service";

export interface Shares {
  service: ShareService;
  start(): void;
  /** Stops the timers and removes the context line. */
  stop(): void;
}

const made = new WeakMap<Runtime, Shares>();

/** The share service of a runtime. The same one every time. */
export function sharesOf(runtime: Runtime): Shares {
  const existing = made.get(runtime);
  if (existing) return existing;
  const { store, hub, clock, orchestrator, log } = runtime;
  const service = new ShareService({ store, hub, clock, orchestrator, log });
  const removeProvider = orchestrator.addContextProvider(service.contextProvider);
  const shares: Shares = {
    service,
    start: () => service.start(),
    stop() {
      service.stop();
      removeProvider();
      made.delete(runtime);
    },
  };
  made.set(runtime, shares);
  return shares;
}

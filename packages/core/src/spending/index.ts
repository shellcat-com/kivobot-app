// @kivobot/core/spending: spending limits for providers billed per token (M2, T39).
// `spendingOf(runtime)` gives the one guard of a runtime and adds its gate. The daemon calls it
// before `runtime.start()`, so held runs stay queued during recovery, and `.start()` after.

import type { Runtime } from "../runtime";
import { SpendingGuard } from "./service";

export {
  dollars,
  type LimitState,
  limitsFor,
  MONTH_LOOKBACK_MS,
  measureSpend,
  nearLimits,
  reachedLimit,
  type Spend,
  WARN_SHARE,
} from "./math";
export {
  CARDS_KEY,
  isMetered,
  noticeText,
  SPENDING_GATE,
  type SpendingDeps,
  SpendingGuard,
} from "./service";

export interface Spending {
  guard: SpendingGuard;
  start(): void;
  /** Stops the timer and removes the gate. */
  stop(): void;
}

const made = new WeakMap<Runtime, Spending>();

/** The spending guard of a runtime. The same one every time. */
export function spendingOf(runtime: Runtime): Spending {
  const existing = made.get(runtime);
  if (existing) return existing;
  const { store, hub, clock, orchestrator, log } = runtime;
  const guard = new SpendingGuard({
    store,
    hub,
    clock,
    orchestrator,
    log,
    settings: () => runtime.settings(),
  });
  const removeGate = orchestrator.addGate(guard.gate);
  const spending: Spending = {
    guard,
    start: () => guard.start(),
    stop() {
      guard.stop();
      removeGate();
      made.delete(runtime);
    },
  };
  made.set(runtime, spending);
  return spending;
}

// @kivobot/core/attention: snooze and pause for one bot (master plan 4.19).
// `attentionOf(runtime)` gives the one service of a runtime and adds the paused-bot gate.
//
// The daemon calls `attentionOf(runtime)` before `runtime.start()`, so a paused bot's queued
// runs stay queued during recovery, and `.start()` after it, which wakes bots whose snooze
// ended while KivoBot was off and arms a timer for the rest.

import type { Runtime } from "../runtime";
import { AttentionService } from "./service";

export {
  AttentionService,
  type AttentionServiceDeps,
  SNOOZED_AT_KEY,
  type WakeReason,
} from "./service";

export interface Attention {
  service: AttentionService;
  start(): void;
  /** Stops the timers and removes the gate. */
  stop(): void;
}

const made = new WeakMap<Runtime, Attention>();

/** The attention service of a runtime. The same one every time. */
export function attentionOf(runtime: Runtime): Attention {
  const existing = made.get(runtime);
  if (existing) return existing;
  const { store, hub, clock, orchestrator, broker, log } = runtime;
  const service = new AttentionService({ store, hub, clock, orchestrator, broker, log });
  const removeGate = orchestrator.addGate(service.gate);
  const attention: Attention = {
    service,
    start: () => service.start(),
    stop() {
      service.stop();
      removeGate();
      made.delete(runtime);
    },
  };
  made.set(runtime, attention);
  return attention;
}

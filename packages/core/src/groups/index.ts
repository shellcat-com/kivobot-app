// @kivobot/core/groups: group chats (M2, T41). `groupsOf(runtime)` gives the one service of
// a runtime, with its context line and its pause gate added to the orchestrator.
//
// The daemon calls `groupsOf(runtime)` before `runtime.start()`, so group rows follow every
// run change during recovery, and `.start()` after it, which wakes groups whose snooze ended
// while KivoBot was off.

import type { Runtime } from "../runtime";
import { GroupService } from "./service";

export {
  type ChatMark,
  fitSaid,
  formatSaid,
  groupContextLines,
  type Said,
  type SaidLine,
  saidSinceLastTurn,
} from "./context";
export { namedBots, withoutCode } from "./mentions";
export { type GroupSendInput, GroupService, type GroupServiceDeps, recipientsOf } from "./service";
export { exportGroup, groupHandoffPart } from "./transcript";

export interface Groups {
  service: GroupService;
  start(): void;
  /** Stops the timers and removes the context line and the gate. */
  stop(): void;
}

const made = new WeakMap<Runtime, Groups>();

/** The group service of a runtime. The same one every time. */
export function groupsOf(runtime: Runtime): Groups {
  const existing = made.get(runtime);
  if (existing) return existing;
  const { store, hub, clock, orchestrator, log } = runtime;
  const service = new GroupService({ store, hub, clock, orchestrator, log });
  const removeProvider = orchestrator.addContextProvider(service.contextProvider);
  const removeGate = orchestrator.addGate(service.pausedGate);
  const groups: Groups = {
    service,
    start: () => service.start(),
    stop() {
      service.close();
      removeProvider();
      removeGate();
      made.delete(runtime);
    },
  };
  made.set(runtime, groups);
  return groups;
}

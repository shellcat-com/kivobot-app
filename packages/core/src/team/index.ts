// @kivobot/core/team: the team bus (master plan 4.9), the waiting rule (4.7), and a bot's
// questions and notices to the user. `createTeamBus` wires them to a runtime.

import { MemoryService } from "../memory";
import type { Runtime } from "../runtime";
import { TeamService } from "./service";
import { UserChannel } from "./user";
import { Waiter } from "./wait";

export {
  type Caller,
  listExchanges,
  MAX_ASKS_PER_RUN,
  MAX_CHAIN_BOTS,
  TEAM_LOG_LIMIT,
  type TeamMemberView,
  TeamService,
  type TeamServiceDeps,
  type ToolText,
  unusedAvatar,
  type WaitOptions,
} from "./service";
export { type AskInput, NOTIFY_INTERVAL_MS, UserChannel, type UserChannelDeps } from "./user";
export {
  type FollowUp,
  type FollowUpFn,
  laterNote,
  WAIT_LIMIT_MS,
  type WaitContext,
  Waiter,
  type WaiterDeps,
  type WaitResult,
} from "./wait";

export interface TeamBus {
  memory: MemoryService;
  waiter: Waiter;
  team: TeamService;
  user: UserChannel;
  /** Removes the context providers. */
  close(): void;
}

/**
 * Builds the memory service, the waiter, the team service, and the user channel on a
 * runtime, and adds their context providers. Call `start()` on the result after
 * `runtime.start()`, so exchanges cut off by a restart are picked up again.
 */
export function createTeamBus(
  runtime: Runtime,
  options: { dataDir: string },
): TeamBus & { start(): void } {
  const { store, hub, clock, orchestrator, log } = runtime;
  const memory = new MemoryService({
    dataDir: options.dataDir,
    store,
    hub,
    clock,
    settings: () => runtime.settings(),
    log,
  });
  const waiter = new Waiter({ orchestrator, clock, log });
  const team = new TeamService({
    store,
    hub,
    clock,
    orchestrator,
    bots: runtime.bots,
    memory,
    waiter,
    log,
  });
  const user = new UserChannel({ store, hub, clock, orchestrator, waiter });
  const removers = [
    orchestrator.addContextProvider(memory.contextProvider),
    orchestrator.addContextProvider(team.contextProvider),
    orchestrator.addContextProvider(waiter.contextProvider),
  ];
  return {
    memory,
    waiter,
    team,
    user,
    start() {
      memory.ensureStarterFiles();
      team.resume();
    },
    close() {
      for (const remove of removers) remove();
    },
  };
}

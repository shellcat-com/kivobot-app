import type { BotState } from "@kivobot/contracts";

/** States in which the bot has a run going, so the button is Stop and Enter queues. */
export const WORKING_STATES: ReadonlySet<BotState> = new Set([
  "thinking",
  "working",
  "waiting_approval",
  "waiting_user",
  "blocked",
]);

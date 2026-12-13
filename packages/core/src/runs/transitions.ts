import type { RunStatus } from "@kivobot/contracts";

// The run state machine of master plan 4.5, as data. The orchestrator checks every change
// against it, and the lifecycle tests check that every arrow happens.

export type Transition = readonly [from: RunStatus, to: RunStatus];

/** The arrows drawn in the 4.5 diagram. */
export const DIAGRAM_TRANSITIONS: readonly Transition[] = [
  ["queued", "starting"],
  ["starting", "running"],
  ["starting", "failed"],
  ["running", "waiting_approval"],
  ["waiting_approval", "running"],
  ["running", "waiting_user"],
  ["waiting_user", "running"],
  ["running", "completed"],
  ["running", "failed"],
  ["queued", "cancelled"],
  ["running", "cancelled"],
  ["waiting_approval", "cancelled"],
  ["waiting_user", "cancelled"],
  ["waiting_approval", "expired"],
  ["running", "interrupted"],
];

/**
 * Arrows the diagram leaves out that the rules in 4.5 to 4.7 still need. Each has its reason.
 */
export const EXTRA_TRANSITIONS: ReadonlyArray<{ transition: Transition; why: string }> = [
  { transition: ["starting", "cancelled"], why: "Stop while the engine is starting." },
  {
    transition: ["starting", "interrupted"],
    why: "The daemon restarted while the engine was starting.",
  },
  {
    transition: ["waiting_approval", "interrupted"],
    why: "The daemon restarted while a card was open.",
  },
  {
    transition: ["waiting_user", "interrupted"],
    why: "The daemon restarted while a question was open.",
  },
  {
    transition: ["waiting_user", "expired"],
    why: "A question from a routine or another bot timed out (backgroundCardMinutes).",
  },
  {
    transition: ["waiting_approval", "failed"],
    why: "The engine died, timed out, or refused the answer while a card was open.",
  },
  {
    transition: ["waiting_user", "failed"],
    why: "The engine died, timed out, or refused the answer while a question was open.",
  },
  {
    transition: ["waiting_approval", "waiting_user"],
    why: "An approval was answered while a question of the same run is still open.",
  },
  {
    transition: ["waiting_user", "waiting_approval"],
    why: "A question was answered while an approval of the same run is still open.",
  },
];

const ALLOWED = new Set(
  [...DIAGRAM_TRANSITIONS, ...EXTRA_TRANSITIONS.map((e) => e.transition)].map(
    ([from, to]) => `${from}>${to}`,
  ),
);

export function canTransition(from: RunStatus, to: RunStatus): boolean {
  return from === to || ALLOWED.has(`${from}>${to}`);
}

/** Runs that hold a slot when they are not marked as waiting (master plan 4.5). */
export const WORKING_STATUSES: readonly RunStatus[] = ["starting", "running"];
/** Runs that are active: started and not ended. */
export const ACTIVE_STATUSES: readonly RunStatus[] = [
  "starting",
  "running",
  "waiting_approval",
  "waiting_user",
];
export const ENDED_STATUSES: readonly RunStatus[] = [
  "completed",
  "failed",
  "cancelled",
  "interrupted",
  "expired",
];

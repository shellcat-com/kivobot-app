import type { Settings } from "@kivobot/contracts";
import type { RunRecord } from "../ports";

// The check that decides whether a queued run may start is a list of gates (master plan 4.5).
// A later task adds its own with `Orchestrator.addGate`, such as the paused-bot gate of T23.

export interface GateContext {
  settings: Settings;
  /** Runs that hold a slot now. */
  running: number;
  /** True when starting this run opens a new engine process. */
  opensEngine: boolean;
  /** True for a helper's run (4.20). */
  isChild: boolean;
}

export interface GateHold {
  /** Why the run waits, in plain words. */
  reason: string;
  /** True when no other queued run can start either, so the scan stops. */
  all?: boolean;
  /**
   * True when only this run waits: the bot's next queued run may start ahead of it, such as
   * a run in the bot's own chat while its group is paused (M2, T41).
   */
  thisRunOnly?: boolean;
}

export interface RunGate {
  name: string;
  /** null lets the run start. A hold keeps it queued. */
  check(run: RunRecord, ctx: GateContext): GateHold | null;
}

/** Pause all: while it is on, no queued run starts. */
export const pausedGate: RunGate = {
  name: "paused",
  check: (_run, ctx) => (ctx.settings.paused ? { reason: "Pause all is on.", all: true } : null),
};

/** The global cap on runs that work at once. */
export const capGate: RunGate = {
  name: "cap",
  check: (_run, ctx) =>
    ctx.running >= ctx.settings.maxConcurrentRuns
      ? { reason: "Waiting for a free slot.", all: true }
      : null,
};

export const MEMORY_GATE = "memory";

/** Memory pressure at level 2 or more holds a run that would start an engine process. */
export function memoryGate(pressureHigh: () => boolean): RunGate {
  return {
    name: MEMORY_GATE,
    check: (_run, ctx) =>
      ctx.opensEngine && pressureHigh() ? { reason: "Waiting for memory." } : null,
  };
}

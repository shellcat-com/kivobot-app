import type { EventHub } from "@kivobot/core/events";
import type { CoreStore, RunRecord } from "@kivobot/core/ports";
import { ACTIVE_STATUSES, type RunGate } from "@kivobot/core/runs";

// The run gate of an update (T51). From the click until a program's update ends, a queued run
// on that program waits, so no session starts on a program while it is being replaced. A run
// already working is not touched: the update waits for it instead.
//
// One run is let through while the update still waits: a helper whose bot run is working.
// That bot run waits for its helper, and the update waits for that bot run, so holding the
// helper would stop all three. Once the update's command has started, helpers wait too.

export const UPDATE_GATE = "updates";

/** The provider a run works on: a helper's own provider, else its bot's. */
export function connectionOfRun(store: CoreStore, run: RunRecord): string | null {
  return run.helper?.connectionId ?? store.bots.get(run.botId)?.connectionId ?? null;
}

export class UpdateGate {
  /** Held providers, by connection id: the program's name, and whether its command started. */
  private readonly held = new Map<string, { label: string; started: boolean }>();
  /** Runs the user was told about, so each gets one notice. */
  private readonly told = new Set<string>();

  constructor(private readonly deps: { store: CoreStore; hub: EventHub }) {}

  readonly gate: RunGate = {
    name: UPDATE_GATE,
    check: (run) => {
      const connectionId = connectionOfRun(this.deps.store, run);
      const entry = connectionId === null ? undefined : this.held.get(connectionId);
      if (entry === undefined) return null;
      if (!entry.started && this.parentIsWorking(run)) return null;
      const reason = waitingReason(entry.label);
      this.tell(run.id, reason);
      return { reason };
    },
  };

  hold(connectionId: string, label: string): void {
    if (!this.held.has(connectionId)) this.held.set(connectionId, { label, started: false });
  }

  /** The update's command is about to start: from now on helpers wait as well. */
  begin(connectionId: string): void {
    const entry = this.held.get(connectionId);
    if (entry) entry.started = true;
  }

  release(connectionId: string): void {
    this.held.delete(connectionId);
  }

  isHeld(connectionId: string): boolean {
    return this.held.has(connectionId);
  }

  private parentIsWorking(run: RunRecord): boolean {
    if (run.parentRunId === null) return false;
    const parent = this.deps.store.runs.get(run.parentRunId);
    return parent ? ACTIVE_STATUSES.includes(parent.status) : false;
  }

  /** The chat shows no gate's reason, so a held run gets a notice once. */
  private tell(runId: string, reason: string): void {
    if (this.told.has(runId)) return;
    this.told.add(runId);
    if (this.told.size > 500) this.told.delete(this.told.values().next().value as string);
    // After the orchestrator's own commit has finished.
    queueMicrotask(() =>
      this.deps.hub.commit((emit) => emit({ type: "notice", level: "info", text: reason })),
    );
  }
}

export function waitingReason(label: string): string {
  return `Waiting for the ${label} update to finish.`;
}

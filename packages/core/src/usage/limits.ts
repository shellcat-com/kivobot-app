import type { LimitState, LimitWindow, ProviderLimits } from "@kivobot/contracts";

// The rules for a provider's limits over time (M2, T32): a window that has reset shows 0 %,
// sparse updates merge into what is known, and the state follows the fullest window.

export type Limits = Omit<ProviderLimits, "updatedAt">;

/** A window this full or fuller is close to its limit. */
export const CLOSE_PERCENT = 80;

const RANK: Record<LimitState, number> = { ok: 0, close: 1, reached: 2 };

function passed(iso: string | null, now: number): boolean {
  return iso !== null && Date.parse(iso) <= now;
}

/** The state the windows give: the fullest one, and when it resets. */
export function stateOf(windows: LimitWindow[]): { state: LimitState; resetsAt: string | null } {
  const top = Math.max(0, ...windows.map((w) => w.usedPercent));
  const state: LimitState = top >= 100 ? "reached" : top >= CLOSE_PERCENT ? "close" : "ok";
  if (state === "ok") return { state, resetsAt: null };
  const binding = windows
    .filter((w) => w.usedPercent === top && w.resetsAt !== null)
    .map((w) => w.resetsAt as string)
    .sort()
    .at(-1);
  return { state, resetsAt: binding ?? null };
}

/**
 * Limits as they stand at `now`. A window whose reset time has passed is empty again, with
 * no reset time. When the overall reset time has passed, the state comes from the windows
 * again, or is OK when there are none.
 */
export function expireLimits<T extends Limits>(limits: T, now: number): T {
  const windows = limits.windows.map((w) =>
    passed(w.resetsAt, now) ? { ...w, usedPercent: 0, resetsAt: null } : w,
  );
  const windowsChanged = windows.some((w, i) => w !== limits.windows[i]);
  if (!passed(limits.resetsAt, now)) return windowsChanged ? { ...limits, windows } : limits;
  return { ...limits, windows, ...stateOf(windows) };
}

/**
 * Merges an update into the limits known for the same connection. Codex sends sparse
 * updates, so a window the update leaves out keeps its last value, matched by its length.
 * The state is the worse of the update's own state and what the merged windows give.
 */
export function mergeLimits(stored: Limits | null, update: Limits, now: number): Limits {
  const base = stored ? expireLimits(stored, now) : null;
  const windows = [...(base?.windows ?? [])];
  for (const w of update.windows) {
    const at = windows.findIndex((x) => x.windowMinutes === w.windowMinutes);
    if (at === -1) windows.push(w);
    else windows[at] = w;
  }
  windows.sort((a, b) => (a.windowMinutes ?? Infinity) - (b.windowMinutes ?? Infinity));
  const fromWindows = stateOf(windows);
  const own = expireLimits({ ...update, windows: [] }, now);
  const worst = RANK[own.state] >= RANK[fromWindows.state] ? own : fromWindows;
  return {
    state: worst.state,
    resetsAt: worst.state === "ok" ? null : worst.resetsAt,
    windows,
  };
}

/** True when two limits say the same, whenever they were reported. */
export function sameLimits(a: Limits, b: Limits): boolean {
  return (
    a.state === b.state &&
    a.resetsAt === b.resetsAt &&
    a.windows.length === b.windows.length &&
    a.windows.every((w, i) => {
      const o = b.windows[i];
      return (
        o !== undefined &&
        w.windowMinutes === o.windowMinutes &&
        w.usedPercent === o.usedPercent &&
        w.resetsAt === o.resetsAt
      );
    })
  );
}

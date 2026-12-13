import { useEffect, useRef } from "react";
import { create } from "zustand";
import type { BoardStatus } from "./useBoard";

// View state for the board: only whether the Stop all confirm is open, so the command
// palette can ask for it too. Nothing here goes to the daemon.

export const useBoardUi = create<{ stopAllOpen: boolean; setStopAll: (open: boolean) => void }>()(
  (set) => ({
    stopAllOpen: false,
    setStopAll: (stopAllOpen) => set({ stopAllOpen }),
  }),
);

/**
 * What the board does with a Stop all request:
 * - "wait": the list has not arrived, so the count is not known yet. Keep the request.
 * - "confirm": show the confirm step.
 * - "none": nothing is running. Say so and drop the request.
 * - "drop": the list failed or the daemon is away. Drop the request without a notice.
 */
export type StopAllStep = "idle" | "wait" | "confirm" | "none" | "drop";

export function stopAllStep(input: {
  requested: boolean;
  status: BoardStatus;
  offline: boolean;
  count: number;
}): StopAllStep {
  if (!input.requested) return "idle";
  if (input.offline || input.status === "error") return "drop";
  if (input.status === "loading") return "wait";
  return input.count === 0 ? "none" : "confirm";
}

/**
 * Drops a Stop all request when the board closes, so the confirm cannot open by itself the
 * next time the board does.
 */
export function useDropStopAllOnClose(): void {
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      // React's strict mode runs this cleanup once right after the first mount. The check
      // one step later keeps a request the palette made just before the board opened.
      queueMicrotask(() => {
        if (!mounted.current) useBoardUi.getState().setStopAll(false);
      });
    };
  }, []);
}

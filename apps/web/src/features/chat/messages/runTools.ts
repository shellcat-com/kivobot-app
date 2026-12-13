import { create } from "zustand";
import { call } from "../../../client/rpc";
import { toolCallsIn } from "./runInfo";

// The daemon's count of a finished run's tool calls, for the run footer (T49). The page
// holds only the part of a chat it has loaded, so for a run that starts above that part it
// asks the daemon, which reads every item of the run. A finished run does not change, so
// each run is asked for once.

interface RunTools {
  counts: Record<string, number>;
}

export const useRunTools = create<RunTools>(() => ({ counts: {} }));

const asked = new Set<string>();

/** Asks the daemon for the run's tool calls, once. A failed request may be tried again. */
export function countRunTools(runId: string): void {
  if (asked.has(runId)) return;
  asked.add(runId);
  call("runs.get", { id: runId }).then(
    (r) =>
      useRunTools.setState((s) => ({ counts: { ...s.counts, [runId]: toolCallsIn(r.items) } })),
    () => {
      asked.delete(runId);
    },
  );
}

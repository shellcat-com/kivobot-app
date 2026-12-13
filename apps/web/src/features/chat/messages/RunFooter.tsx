import { useEffect } from "react";
import { useAppStore } from "../../../hooks";
import { holdsWholeRun, selectFooter } from "./runInfo";
import { countRunTools, useRunTools } from "./runTools";

/**
 * One quiet line under the last reply of a finished run (T49): "Took 2 min 14 s · 6 tools
 * · $0.04", or "Stopped after 12 s". Nothing while the run is going. When the page does not
 * hold the whole run, the tool count comes from the daemon.
 */
export function RunFooter(props: { itemId: string; runId: string | null }) {
  const { itemId, runId } = props;
  const counted = useRunTools((s) => (runId === null ? undefined : s.counts[runId]));
  const text = useAppStore((s) => selectFooter(s, itemId, runId, counted));
  const partial = useAppStore((s) => runId !== null && !holdsWholeRun(s, runId));
  const ask = text !== null && partial && counted === undefined;
  useEffect(() => {
    if (ask && runId !== null) countRunTools(runId);
  }, [ask, runId]);
  if (text === null) return null;
  return (
    <p data-testid="run-footer" className="text-caption text-faint tabular-nums">
      {text}
    </p>
  );
}

import { useEffect, useMemo, useState } from "react";
import { call } from "../client/rpc";
import { RequestError } from "../client/socket";
import { useAppStore } from "../state/store";

/**
 * A bot's routines. Loads them with `routines.list`, then follows `routine.updated` and
 * `routine.deleted`. Until the routines task merges, `error` is "not_implemented".
 */
export function useRoutines(botId: string | null) {
  const all = useAppStore((s) => s.routines);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (botId === null) return;
    let cancelled = false;
    setLoading(true);
    call("routines.list", { botId })
      .then((r) => {
        if (cancelled) return;
        useAppStore.getState().routinesLoaded(r.routines);
        setError(null);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof RequestError ? e.error.code : String(e));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [botId]);

  const routines = useMemo(
    () => (botId === null ? [] : Object.values(all).filter((r) => r.botId === botId)),
    [botId, all],
  );

  return { routines, loading, error };
}

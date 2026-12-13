import { useCallback, useState } from "react";
import { call } from "../../client/rpc";
import { RequestError } from "../../client/socket";
import { useConnections } from "../../hooks";
import { loadModels } from "./models";

/**
 * Refresh: check every provider again. Until the connections task (T10) is merged the
 * daemon answers `not_implemented`; then the list is read again instead. Models of ready
 * providers reload too.
 */
export function useRefresh() {
  const { refresh, connections } = useConnections();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      try {
        await refresh();
      } catch (e) {
        if (e instanceof RequestError && e.error.code === "not_implemented") {
          await call("connections.list", {});
        } else throw e;
      }
      await Promise.all(
        connections
          .filter((c) => c.state === "connected" || c.state === "untested_version")
          .map((c) => loadModels(c.id, true)),
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [refresh, connections]);
  return { refresh: run, busy, error };
}

/** `connections.update`, with the error kept for the row that asked. */
export function useUpdateConnection() {
  const [error, setError] = useState<string | null>(null);
  const update = useCallback(
    async (params: {
      id: string;
      enabled?: boolean;
      displayName?: string | null;
      binaryPathOverride?: string | null;
      launchArgs?: string[];
      workingFolder?: string | null;
    }) => {
      setError(null);
      try {
        await call("connections.update", params);
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        return false;
      }
    },
    [],
  );
  return { update, error, clearError: () => setError(null) };
}

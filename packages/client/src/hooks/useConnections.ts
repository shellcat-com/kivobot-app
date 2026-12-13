import type { Connection } from "@kivobot/contracts";
import { useMemo } from "react";
import { call } from "../client/rpc";
import { useAppStore } from "../state/store";

/** A connection a new bot or a new run can use. */
export function isReady(connection: Connection): boolean {
  return (
    connection.enabled &&
    (connection.state === "connected" || connection.state === "untested_version")
  );
}

export function useConnections() {
  const byId = useAppStore((s) => s.connections);
  const connections = useMemo(
    () => Object.values(byId).sort((a, b) => a.label.localeCompare(b.label)),
    [byId],
  );
  const ready = useMemo(() => connections.filter(isReady), [connections]);
  return {
    connections,
    ready,
    byId,
    models: (connectionId: string, refresh = false) =>
      call("connections.models", { connectionId, refresh }),
    refresh: () => call("connections.refresh", {}),
  };
}

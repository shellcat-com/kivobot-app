import { useEffect } from "react";
import { useConnectionStatus } from "../../hooks";
import { availableRows, loadUpdates, useUpdates } from "./store";

/**
 * How many programs have a newer version, for the dot on Your menu. Reads the rows once the
 * page is connected; the live events keep them current.
 */
export function useUpdateCount(): number {
  const { connection } = useConnectionStatus();
  const rows = useUpdates((s) => s.rows);
  useEffect(() => {
    if (connection === "open") void loadUpdates();
  }, [connection]);
  return availableRows(rows).length;
}

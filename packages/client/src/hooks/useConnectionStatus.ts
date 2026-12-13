import { useAppStore } from "../state/store";

/** "open" when the page talks to the daemon. "signed_out" needs a new launch link. */
export function useConnectionStatus() {
  const connection = useAppStore((s) => s.connection);
  const ready = useAppStore((s) => s.ready);
  return { connection, ready };
}

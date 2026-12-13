import { useCallback } from "react";
import { call } from "../client/rpc";
import { useAppStore } from "../state/store";

/** Asks the daemon for the usage summary and keeps the answer, or the failure, in the store. */
export function refreshUsage(): Promise<void> {
  return call("usage.summary", {}).then(
    (summary) => useAppStore.setState({ usage: summary, usageError: false }),
    () => useAppStore.setState({ usageError: true }),
  );
}

/**
 * The usage summary (T32): each provider's last limits and today's runs and tokens. `refresh`
 * asks the daemon again. `usage.updated` keeps it current while the page is open. The error
 * lives in the store, so every view of the summary sees it.
 */
export function useUsage() {
  const usage = useAppStore((s) => s.usage);
  const error = useAppStore((s) => s.usageError);
  const refresh = useCallback(() => {
    void refreshUsage();
  }, []);
  return { usage, error, refresh };
}

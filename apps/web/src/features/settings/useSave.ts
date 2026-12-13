import type { SettingsPatch } from "@kivobot/contracts";
import { useCallback, useRef, useState } from "react";
import { useConnectionStatus, useSettings } from "../../hooks";

/**
 * Saves one setting with `app.setSettings`. Keeps the last failed patch so Retry can send it
 * again. `readOnly` is true while the daemon is unreachable (master plan 5.2).
 */
export function useSave() {
  const { settings, save } = useSettings();
  const { connection } = useConnectionStatus();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const last = useRef<SettingsPatch | null>(null);

  const run = useCallback(
    async (patch: SettingsPatch) => {
      last.current = patch;
      setBusy(true);
      setError(null);
      try {
        await save(patch);
        last.current = null;
        return true;
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
        return false;
      } finally {
        setBusy(false);
      }
    },
    [save],
  );

  const clear = useCallback(() => {
    last.current = null;
    setError(null);
  }, []);

  return {
    settings,
    readOnly: connection !== "open" || settings === null,
    busy,
    error,
    save: run,
    retry: () => (last.current ? run(last.current) : Promise.resolve(true)),
    /** The patch Retry would send, or null. */
    pending: () => last.current,
    /** Drops the failed patch and its error, so Retry cannot send it later. */
    clear,
  };
}

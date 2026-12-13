import { useCallback, useEffect, useState } from "react";
import { type AppControls, desktopControls, type UpdateStatus } from "../desktop/appControls";

// KivoBot's own row (T51 with T57). In the Mac app it uses the app's updater, the same one as
// Settings → About. In a browser tab there is none, and the row says updates come with the
// Mac app.

export interface KivoBotUpdate {
  controls: AppControls;
  status: UpdateStatus | null;
  busy: boolean;
  failed: boolean;
  check(): void;
  install(): void;
  restart(): void;
}

/** null in a browser tab. */
export function useKivoBotUpdate(): KivoBotUpdate | null {
  const [controls] = useState(desktopControls);
  const [status, setStatus] = useState<UpdateStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const refresh = useCallback(async () => {
    if (!controls) return;
    try {
      setStatus(await controls.updates());
    } catch {
      setFailed(true);
    }
  }, [controls]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // While a check or a download runs, read the progress, as Settings → About does.
  const moving = status?.state === "checking" || status?.state === "downloading";
  useEffect(() => {
    if (!moving) return;
    const timer = setInterval(() => void refresh(), 500);
    return () => clearInterval(timer);
  }, [moving, refresh]);

  if (!controls) return null;
  const run = (action: () => Promise<UpdateStatus | undefined>) => {
    setBusy(true);
    setFailed(false);
    action()
      .then((next) => {
        if (next) setStatus(next);
      })
      .catch(() => setFailed(true))
      .finally(() => setBusy(false));
  };
  return {
    controls,
    status,
    busy,
    failed,
    check: () => run(() => controls.check()),
    install: () => run(() => controls.install()),
    restart: () =>
      run(async () => {
        await controls.restart();
        return undefined;
      }),
  };
}

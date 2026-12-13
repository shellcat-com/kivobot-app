import type { ScreenController, ScreenInput, ScreenStatus } from "@kivobot/contracts";
import { useCallback, useEffect, useState } from "react";
import { call } from "../../client/rpc";
import { useConnectionStatus } from "../../hooks";
import { type ScreenFrame, useScreenStore } from "./store";

// The Screen tab's link to the daemon (M2, T42).

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** A bot's browser status, loaded when the tab opens and kept current by live events. */
export function useScreenStatus(botId: string): {
  status: ScreenStatus | null;
  frame: ScreenFrame | null;
  error: string | null;
  reload: () => void;
} {
  const status = useScreenStore((s) => s.statuses[botId] ?? null);
  const frame = useScreenStore((s) => s.frames[botId] ?? null);
  const online = useConnectionStatus().connection === "open";
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!online) return;
    // `tries` changes on Retry, which loads the status again.
    void tries;
    let stale = false;
    call("screen.status", { botId })
      .then((next) => {
        if (stale) return;
        setError(null);
        useScreenStore.getState().setStatus(next);
      })
      .catch((e: unknown) => {
        if (!stale) setError(messageOf(e));
      });
    return () => {
      stale = true;
    };
  }, [botId, online, tries]);
  return { status, frame, error, reload: () => setTries((n) => n + 1) };
}

/** Asks for frames while the tab shows and the page is visible; none while hidden. */
export function useWatchFrames(botId: string, wanted: boolean): void {
  const online = useConnectionStatus().connection === "open";
  useEffect(() => {
    if (!wanted || !online) return;
    let watching = false;
    const set = (on: boolean) => {
      if (on === watching) return;
      watching = on;
      void call("screen.watch", { botId, watching: on }).catch(() => {});
    };
    const sync = () => set(document.visibilityState === "visible");
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      set(false);
    };
  }, [botId, wanted, online]);
}

/** The Screen tab's actions. Each one keeps the store current and reports its own error. */
export function useScreenActions(botId: string) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async (name: string, work: () => Promise<ScreenStatus | null>) => {
    setBusy(name);
    setError(null);
    try {
      const next = await work();
      if (next) useScreenStore.getState().setStatus(next);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(null);
    }
  }, []);

  return {
    busy,
    error,
    setEnabled: (enabled: boolean) =>
      run("enabled", () => call("screen.update", { botId, enabled })),
    forget: (site: string) =>
      run(`forget:${site}`, () => call("screen.update", { botId, forgetSite: site })),
    control: (who: ScreenController) =>
      run(who === "user" ? "takeOver" : "giveBack", () =>
        call("screen.control", { botId, control: who }),
      ),
    openWindow: () => run("window", () => call("screen.openWindow", { botId })),
    close: () => run("close", () => call("screen.close", { botId })),
    /** The user's input goes out at once; a failure shows like any other. */
    input: (input: ScreenInput) => {
      void call("screen.input", { botId, input }).catch((e: unknown) => setError(messageOf(e)));
    },
  };
}

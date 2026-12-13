import type { Appearance } from "@kivobot/contracts";
import { DEFAULT_APPEARANCE } from "@kivobot/ui";
import { useMemo } from "react";
import { useStore } from "zustand";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useAppStore } from "../../hooks";
import { applyAndCache, readCachedAppearance } from "../shell/appearance";
import { useShell } from "../shell/store";
import { createSaver, type LookPatch, type SaveStatus } from "./saver";
import { readUnsent, watchSaveErrors, writeUnsent } from "./unsent";

// The page's one saver, bound to the app store and the daemon. The pane reads it through
// useLook. `startAppearanceSync` (called from register.ts) keeps it in step with
// settings.updated events, from this window or another, and with reconnects. It also sends
// what is pending when the page is left, and raises a notice when a save fails.

export const saver = createSaver({
  saved: () => {
    const settings = useAppStore.getState().settings;
    return {
      appearance: settings?.appearance ?? null,
      animateAvatars: settings?.animateAvatars ?? null,
    };
  },
  fallback: () => readCachedAppearance() ?? (DEFAULT_APPEARANCE as Appearance),
  online: () => useAppStore.getState().connection === "open",
  save: (patch) => call("app.setSettings", patch),
  apply: applyAndCache,
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  restore: readUnsent,
  keep: writeUnsent,
});

let started = false;

export function startAppearanceSync(): void {
  if (started) return;
  started = true;
  useAppStore.subscribe((state, prev) => {
    if (state.settings?.appearance !== prev.settings?.appearance) saver.savedChanged();
    if (state.connection === "open" && prev.connection !== "open") saver.reconnected();
  });
  // The pane may be closed by the time a save fails, so the shell says it.
  watchSaveErrors(saver.store, () => useShell.getState().notify(t("appearance.status.saveFailed")));
  // A reload or a closed window inside the save delay: send now. What does not get out
  // stays in local storage (unsent.ts) and is sent by the next page.
  if (typeof globalThis.addEventListener === "function") {
    globalThis.addEventListener("pagehide", () => void saver.flush());
  }
}

export interface Look {
  appearance: Appearance;
  animateAvatars: boolean;
  status: SaveStatus;
  error: string | null;
  change(patch: LookPatch): void;
  set<K extends keyof Appearance>(key: K, value: Appearance[K]): void;
  retry(): void;
  reset(): void;
}

/** The look on screen and the ways to change it. Re-renders on saved and pending changes. */
export function useLook(): Look {
  const saved = useAppStore((s) => s.settings?.appearance);
  const savedAnimate = useAppStore((s) => s.settings?.animateAvatars);
  const state = useStore(saver.store);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the saver reads these itself.
  const appearance = useMemo(() => saver.appearance(), [saved, state.pending]);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the saver reads these itself.
  const animateAvatars = useMemo(() => saver.animateAvatars(), [savedAnimate, state.pending]);
  return {
    appearance,
    animateAvatars,
    status: state.status,
    error: state.error,
    change: saver.change,
    set: (key, value) => saver.change({ appearance: { [key]: value } }),
    retry: () => void saver.retry(),
    reset: saver.reset,
  };
}

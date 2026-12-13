import type { StoreApi } from "zustand/vanilla";
import { cleanAppearance } from "../shell/appearance";
import { isEmpty, type LookPatch, type SaverState } from "./saver";

// Changes the daemon has not saved yet, kept in local storage next to the appearance cache.
// A reload inside the 300 ms save delay, or while the daemon is away, would otherwise lose
// them: the saved settings arrive and overwrite the cache. The next page reads them back
// and the saver puts them on top again and sends them.

export const UNSENT_KEY = "kivobot.appearance.unsent";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function storage(): Store | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The unsent changes of the page before this one. Damaged fields are dropped. */
export function readUnsent(store: Store | null = storage()): LookPatch {
  try {
    const raw = store?.getItem(UNSENT_KEY);
    if (!raw) return {};
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return {};
    const { appearance, animateAvatars } = value as Record<string, unknown>;
    const out: LookPatch = {};
    const look = cleanAppearance(appearance);
    if (Object.keys(look).length > 0) out.appearance = look;
    if (typeof animateAvatars === "boolean") out.animateAvatars = animateAvatars;
    return out;
  } catch {
    return {};
  }
}

/** Keeps the unsent changes, or clears them once everything is saved. */
export function writeUnsent(pending: LookPatch, store: Store | null = storage()): void {
  try {
    if (isEmpty(pending)) store?.removeItem(UNSENT_KEY);
    else store?.setItem(UNSENT_KEY, JSON.stringify(pending));
  } catch {
    // Private mode or a full disk: a reload may lose an unsent change, as before.
  }
}

/** Calls `notify` once each time a save fails. Returns a function that stops watching. */
export function watchSaveErrors(store: StoreApi<SaverState>, notify: () => void): () => void {
  return store.subscribe((state, prev) => {
    if (state.status === "error" && prev.status !== "error") notify();
  });
}

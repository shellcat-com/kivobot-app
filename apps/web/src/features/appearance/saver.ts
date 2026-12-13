import type { Appearance, SettingsPatch } from "@kivobot/contracts";
import { DEFAULT_APPEARANCE } from "@kivobot/ui";
import { createStore, type StoreApi } from "zustand/vanilla";

// The save flow for the Appearance pane (T16 packet, point 8). A change goes on the screen
// at once and waits here as `pending`. After `delayMs` with no further change it is sent
// with app.setSettings. A failed save keeps the change on screen and shows Retry. While the
// daemon is unreachable the change stays on screen and is sent when it is back (5.2).
// Changes not yet saved are also handed to `keep`, so a reload does not lose them: the next
// page starts with them pending (`restore`) and sends them.

export const SAVE_DELAY_MS = 300;

/** What this pane changes: the look, and the "Animate avatars" switch. */
export interface LookPatch {
  appearance?: Partial<Appearance>;
  animateAvatars?: boolean;
}

export type SaveStatus = "idle" | "waiting" | "saving" | "error" | "offline";

export interface SaverState {
  pending: LookPatch;
  status: SaveStatus;
  error: string | null;
}

export interface SaverDeps {
  /** The saved values from the daemon, or null before the first snapshot. */
  saved(): { appearance: Appearance | null; animateAvatars: boolean | null };
  /** The look applied before settings arrived (the local cache), used until they do. */
  fallback(): Appearance;
  online(): boolean;
  save(patch: SettingsPatch): Promise<unknown>;
  /** Puts a look on the screen and keeps the local cache in step. */
  apply(appearance: Appearance): void;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  /** Changes left unsent by the page before this one. They start out pending. */
  restore?(): LookPatch;
  /** Called with the unsent changes each time they change. Empty means all are saved. */
  keep?(pending: LookPatch): void;
  delayMs?: number;
}

export interface Saver {
  store: StoreApi<SaverState>;
  /** The look on screen: the saved values with the pending changes on top. */
  appearance(): Appearance;
  animateAvatars(): boolean;
  change(patch: LookPatch): void;
  /** Sends the pending changes now. */
  flush(): Promise<void>;
  retry(): Promise<void>;
  /** Everything back to the defaults, through the same flow. */
  reset(): void;
  /** Call when the saved settings change, from this window or another. */
  savedChanged(): void;
  /** Call when the connection to the daemon opens again. */
  reconnected(): void;
}

export function isEmpty(patch: LookPatch): boolean {
  return (
    (patch.appearance === undefined || Object.keys(patch.appearance).length === 0) &&
    patch.animateAvatars === undefined
  );
}

function merge(a: LookPatch, b: LookPatch): LookPatch {
  const out: LookPatch = { ...a };
  if (b.appearance) out.appearance = { ...a.appearance, ...b.appearance };
  if (b.animateAvatars !== undefined) out.animateAvatars = b.animateAvatars;
  return out;
}

/** What is still pending after `sent` was saved: only fields changed again since. */
export function remainder(pending: LookPatch, sent: LookPatch): LookPatch {
  const out: LookPatch = {};
  const left: Partial<Appearance> = {};
  for (const [key, value] of Object.entries(pending.appearance ?? {})) {
    const k = key as keyof Appearance;
    if (sent.appearance?.[k] !== value) (left as Record<string, unknown>)[k] = value;
  }
  if (Object.keys(left).length > 0) out.appearance = left;
  if (pending.animateAvatars !== undefined && pending.animateAvatars !== sent.animateAvatars) {
    out.animateAvatars = pending.animateAvatars;
  }
  return out;
}

export function toSettingsPatch(patch: LookPatch): SettingsPatch {
  const out: SettingsPatch = {};
  if (patch.appearance && Object.keys(patch.appearance).length > 0) {
    out.appearance = patch.appearance;
  }
  if (patch.animateAvatars !== undefined) out.animateAvatars = patch.animateAvatars;
  return out;
}

/** A patch with no empty parts, so an empty one is always `{}`. */
function toLookPatch(patch: LookPatch): LookPatch {
  const out: LookPatch = {};
  if (patch.appearance && Object.keys(patch.appearance).length > 0) {
    out.appearance = patch.appearance;
  }
  if (patch.animateAvatars !== undefined) out.animateAvatars = patch.animateAvatars;
  return out;
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function createSaver(deps: SaverDeps): Saver {
  const delay = deps.delayMs ?? SAVE_DELAY_MS;
  const restored = toLookPatch(deps.restore?.() ?? {});
  const store = createStore<SaverState>()(() => ({
    pending: restored,
    status: isEmpty(restored) ? "idle" : "waiting",
    error: null,
  }));
  store.subscribe((state, prev) => {
    if (state.pending !== prev.pending) deps.keep?.(state.pending);
  });
  let timer: unknown = null;
  let inFlight = false;
  let again = false;

  const base = (): Appearance => deps.saved().appearance ?? deps.fallback();
  const appearance = (): Appearance => ({
    ...DEFAULT_APPEARANCE,
    ...base(),
    ...store.getState().pending.appearance,
  });
  const animateAvatars = (): boolean =>
    store.getState().pending.animateAvatars ?? deps.saved().animateAvatars ?? true;

  const stopTimer = () => {
    if (timer !== null) deps.clearTimer(timer);
    timer = null;
  };

  const schedule = () => {
    stopTimer();
    timer = deps.setTimer(() => {
      timer = null;
      void flush();
    }, delay);
  };

  async function flush(): Promise<void> {
    stopTimer();
    const { pending } = store.getState();
    if (isEmpty(pending)) {
      store.setState({ status: "idle", error: null });
      return;
    }
    if (!deps.online()) {
      store.setState({ status: "offline", error: null });
      return;
    }
    if (inFlight) {
      again = true;
      return;
    }
    inFlight = true;
    store.setState({ status: "saving", error: null });
    try {
      await deps.save(toSettingsPatch(pending));
      const left = remainder(store.getState().pending, pending);
      store.setState({ pending: left, status: isEmpty(left) ? "idle" : "waiting", error: null });
      if (!isEmpty(left) && timer === null) again = true;
    } catch (e) {
      // The change stays on screen and stays pending, so Retry sends it again.
      store.setState({ status: "error", error: message(e) });
      again = false;
    } finally {
      inFlight = false;
    }
    if (again) {
      again = false;
      await flush();
    }
  }

  const change = (patch: LookPatch) => {
    const pending = merge(store.getState().pending, patch);
    store.setState({
      pending,
      status: store.getState().status === "saving" ? "saving" : "waiting",
    });
    if (patch.appearance) deps.apply(appearance());
    schedule();
  };

  // What the last page left unsent goes out after the usual delay. If the daemon is not
  // reachable yet, flush parks it as "offline" and `reconnected` sends it.
  if (!isEmpty(restored)) schedule();

  return {
    store,
    appearance,
    animateAvatars,
    change,
    flush,
    retry: flush,
    reset: () => change({ appearance: { ...DEFAULT_APPEARANCE }, animateAvatars: true }),
    savedChanged: () => {
      // The shell applies the saved look on its own. Pending changes are newer, so they go
      // back on top once the shell is done.
      if (isEmpty({ appearance: store.getState().pending.appearance })) return;
      deps.setTimer(() => deps.apply(appearance()), 0);
    },
    reconnected: () => {
      const { pending, status } = store.getState();
      if (!isEmpty(pending) && (status === "offline" || status === "error")) void flush();
    },
  };
}

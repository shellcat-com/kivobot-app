import type { Item, Run } from "@kivobot/contracts";
import { create } from "zustand";
import { call } from "../../client/rpc";
import { useAppStore } from "../../hooks";

// What the helpers screens keep for this page:
// - each helper run's `runs.get` answer, loaded once and then kept current by the store's
//   events (see hooks.ts), so closing and opening a block never loads it twice;
// - which blocks are open, so a block that scrolls out of the chat and back stays open;
// - which verdicts were sent, so the button keeps reading "Sent".

export interface LoadedRun {
  run: Run;
  items: Item[];
  helperRuns: Run[];
}

export interface RunEntry {
  status: "loading" | "loaded" | "error";
  data: LoadedRun | null;
  error: string | null;
}

interface HelpersState {
  runs: Record<string, RunEntry>;
  open: Record<string, boolean>;
  sent: Record<string, boolean>;
  setOpen(itemId: string, open: boolean): void;
  markSent(itemId: string): void;
}

export const useHelpersStore = create<HelpersState>()((set) => ({
  runs: {},
  open: {},
  sent: {},
  setOpen: (itemId, open) => set((s) => ({ open: { ...s.open, [itemId]: open } })),
  markSent: (itemId) => set((s) => ({ sent: { ...s.sent, [itemId]: true } })),
}));

const inFlight = new Map<string, Promise<void>>();

/** At most this many loaded runs are kept. Older ones that no open block shows are dropped. */
export const RUN_CACHE_MAX = 24;
/** Runs in the order they were loaded, oldest first. */
let loadedOrder: string[] = [];
/** How many open blocks show each run. A shown run is never dropped. */
const shown = new Map<string, number>();

/** An open block shows this run. Returns the release for when it closes. */
export function holdRun(runId: string): () => void {
  shown.set(runId, (shown.get(runId) ?? 0) + 1);
  return () => {
    const n = (shown.get(runId) ?? 1) - 1;
    if (n <= 0) shown.delete(runId);
    else shown.set(runId, n);
  };
}

function dropOldRuns(): void {
  if (loadedOrder.length <= RUN_CACHE_MAX) return;
  const drop = new Set<string>();
  for (const id of loadedOrder) {
    if (loadedOrder.length - drop.size <= RUN_CACHE_MAX) break;
    if (!shown.has(id) && !inFlight.has(id)) drop.add(id);
  }
  if (drop.size === 0) return;
  loadedOrder = loadedOrder.filter((id) => !drop.has(id));
  useHelpersStore.setState((s) => {
    const runs = { ...s.runs };
    for (const id of drop) delete runs[id];
    return { runs };
  });
}

/**
 * Forgets every loaded run, after a full snapshot: the page's runs and items were replaced,
 * so a kept copy could be stale. Open blocks load again. Which blocks are open stays.
 */
export function forgetLoadedRuns(): void {
  inFlight.clear();
  loadedOrder = [];
  useHelpersStore.setState({ runs: {} });
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Loads a run with `runs.get` unless it is loaded or loading. `force` loads it again, as
 * Retry does after an error.
 */
export function loadRun(runId: string, force = false): Promise<void> {
  const entry = useHelpersStore.getState().runs[runId];
  const running = inFlight.get(runId);
  if (running) return running;
  if (!force && entry && entry.status !== "error") return Promise.resolve();
  const put = (next: RunEntry) =>
    useHelpersStore.setState((s) => ({ runs: { ...s.runs, [runId]: next } }));
  put({ status: "loading", data: entry?.data ?? null, error: null });
  const promise = call("runs.get", { id: runId })
    .then((data) => {
      put({ status: "loaded", data, error: null });
      loadedOrder = [...loadedOrder.filter((id) => id !== runId), runId];
      inFlight.delete(runId);
      dropOldRuns();
    })
    .catch((error: unknown) =>
      put({ status: "error", data: entry?.data ?? null, error: reason(error) }),
    )
    .finally(() => inFlight.delete(runId));
  inFlight.set(runId, promise);
  return promise;
}

/**
 * Forgets loaded runs whenever a full snapshot replaces the page's state. Only a snapshot
 * empties the chats once some were loaded (state/apply.ts). Returns the unsubscribe.
 */
let watching: (() => void) | null = null;

export function forgetRunsOnSnapshot(): () => void {
  watching ??= useAppStore.subscribe((now, before) => {
    if (now.chats === before.chats || Object.keys(now.chats).length > 0) return;
    if (Object.keys(before.chats).length === 0) return;
    forgetLoadedRuns();
  });
  return watching;
}

/** For tests. */
export function resetHelpersStore(): void {
  inFlight.clear();
  loadedOrder = [];
  shown.clear();
  useHelpersStore.setState({ runs: {}, open: {}, sent: {} });
}

import type { Bot, HelperItem, Item, Run } from "@kivobot/contracts";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useShallow } from "zustand/react/shallow";
import { call } from "../../client/rpc";
import { useAppStore, useConnections } from "../../hooks";
import { useModels } from "../connections";
import { holdRun, type LoadedRun, loadRun, useHelpersStore } from "./store";
import {
  connectionFor,
  helperName,
  isEnded,
  jobChain,
  jobModels,
  modelView,
  providerName,
  sortItems,
} from "./words";

const NO_ITEMS: Item[] = [];

let indexedItems: Record<string, Item> | null = null;
let itemIndex = new Map<string, Item[]>();

/**
 * The store's items grouped by run, built once per change of the store's items and shared by
 * every helper block, so a streaming delta does not make each block scan every item.
 */
export function itemsByRun(items: Record<string, Item>): Map<string, Item[]> {
  if (items === indexedItems) return itemIndex;
  const next = new Map<string, Item[]>();
  for (const item of Object.values(items)) {
    if (item.runId === null) continue;
    const list = next.get(item.runId);
    if (list) list.push(item);
    else next.set(item.runId, [item]);
  }
  indexedItems = items;
  itemIndex = next;
  return next;
}

/** The helper's run as this page knows it: from the events first, else from `runs.get`. */
export function useHelperRunRecord(runId: string): Run | null {
  const live = useAppStore((s) => s.runs[runId] ?? null);
  const loaded = useHelpersStore((s) => s.runs[runId]?.data?.run ?? null);
  return live ?? loaded;
}

/**
 * One helper run with its own items. `load` asks for `runs.get` once per page; after that the
 * store's events keep the items current (item.added, item.updated, item.delta, run.updated).
 */
export function useHelperWork(runId: string, load: boolean) {
  const entry = useHelpersStore((s) => s.runs[runId]);
  const run = useHelperRunRecord(runId);
  const live = useAppStore(
    useShallow((s) => (load ? (itemsByRun(s.items).get(runId) ?? NO_ITEMS) : NO_ITEMS)),
  );

  useEffect(() => {
    if (!load) return;
    void loadRun(runId);
    // Kept in the cache while this block shows it (store.ts, RUN_CACHE_MAX).
    return holdRun(runId);
  }, [load, runId]);

  const items = useMemo(() => {
    const merged = new Map<string, Item>();
    for (const item of entry?.data?.items ?? []) merged.set(item.id, item);
    // The store's copy is newer: an event that arrived after `runs.get` replaced it.
    for (const item of live) merged.set(item.id, item);
    return sortItems(merged.values());
  }, [entry?.data?.items, live]);

  return {
    run,
    items,
    status: entry?.status ?? (load ? "loading" : "idle"),
    error: entry?.error ?? null,
    retry: () => loadRun(runId, true),
  };
}

/**
 * Loads the helper's run when the block needs something only `runs.get` has: the usage or
 * the reason of a helper that ended before this page saw its run.
 */
export function useEndedRunDetails(item: HelperItem, run: Run | null): void {
  const needed = run === null && isEnded(item.status);
  useEffect(() => {
    if (needed) void loadRun(item.helperRunId);
  }, [needed, item.helperRunId]);
  // A block on screen keeps its run in the cache, so it is not loaded again and again.
  useEffect(() => holdRun(item.helperRunId), [item.helperRunId]);
}

/** The provider and model a helper runs on, with the model's tags. */
export function useHelperModel(item: HelperItem, run: Run | null) {
  const { connections } = useConnections();
  const connection = connectionFor(item, run, connections);
  const { models } = useModels(connection?.id ?? null);
  const view = modelView(item.model, models);
  const provider = connection ? providerName(connection) : item.providerLabel;
  return {
    connection,
    provider,
    model: view.label,
    tags: view.tags,
    /** "Mock B · Mock B Quick" */
    name: helperName(provider, view.label),
  };
}

/** The time now, ticking each second while `active`. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

const REDUCE = "(prefers-reduced-motion: reduce)";

function subscribeReduce(onChange: () => void): () => void {
  if (typeof globalThis.matchMedia !== "function") return () => {};
  const list = globalThis.matchMedia(REDUCE);
  list.addEventListener("change", onChange);
  return () => list.removeEventListener("change", onChange);
}

function readReduce(): boolean {
  return typeof globalThis.matchMedia === "function" && globalThis.matchMedia(REDUCE).matches;
}

/** True while the user asks for less motion. Follows a change without a reload. */
export function useReducedMotion(): boolean {
  return useSyncExternalStore(subscribeReduce, readReduce, () => false);
}

// ---- last job ----

/** The bot's newest run that is not a helper, from the runs and the chat this page has. */
function useLatestRunId(botId: string): string | null {
  return useAppStore((s) => {
    let best: { id: string; at: string } | null = null;
    for (const run of Object.values(s.runs)) {
      if (run.botId !== botId || run.parentRunId !== null) continue;
      if (!best || run.queuedAt > best.at) best = { id: run.id, at: run.queuedAt };
    }
    const ids = s.chats[botId]?.ids ?? [];
    for (let i = ids.length - 1; i >= 0; i--) {
      const item = s.items[ids[i] as string];
      if (!item || item.runId === null || item.fromHelper) continue;
      if (item.kind === "helper") continue;
      if (!best || item.createdAt > best.at) best = { id: item.runId, at: item.createdAt };
      break;
    }
    return best?.id ?? null;
  });
}

/**
 * The models that worked on the bot's last job, with their usage (master plan 4.20,
 * Honesty). Reads each run of the job with `runs.get`, following `reply` runs back to the
 * run that started the job, and loads again when one of them ends.
 */
export function useLastJob(bot: Bot) {
  const latestId = useLatestRunId(bot.id);
  const latestLive = useAppStore((s) => (latestId ? (s.runs[latestId] ?? null) : null));
  const helperEnded = useAppStore((s) => {
    // Changes when a helper of the latest run ends, so its usage is read again.
    let n = 0;
    for (const run of Object.values(s.runs)) {
      if (run.parentRunId === latestId && isEnded(run.status)) n++;
    }
    return n;
  });
  const [state, setState] = useState<{
    key: string;
    runs: Run[];
    helperRuns: Run[];
    error: string | null;
  } | null>(null);
  const key = `${latestId}:${latestLive?.status ?? ""}:${helperEnded}`;

  useEffect(() => {
    if (latestId === null) return;
    let cancelled = false;
    (async () => {
      const byId: Record<string, Run> = {};
      const helperRuns: Run[] = [];
      let id: string | null = latestId;
      const chain: Run[] = [];
      for (let i = 0; i < 16 && id !== null; i++) {
        const got: LoadedRun = await call("runs.get", { id });
        if (got.run.botId !== bot.id || got.run.parentRunId !== null) break;
        byId[got.run.id] = got.run;
        chain.push(got.run);
        helperRuns.push(...got.helperRuns);
        id = got.run.trigger === "reply" ? got.run.triggerRef : null;
      }
      if (chain.length === 0) return { runs: [], helperRuns: [] };
      const runs = jobChain(chain[0] as Run, byId);
      const inJob = new Set(runs.map((r) => r.id));
      return { runs, helperRuns: helperRuns.filter((h) => inJob.has(h.parentRunId ?? "")) };
    })()
      .then((r) => {
        if (!cancelled) setState({ key, ...r, error: null });
      })
      .catch((e: unknown) => {
        if (!cancelled) {
          setState({
            key,
            runs: [],
            helperRuns: [],
            error: e instanceof Error ? e.message : String(e),
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [key, latestId, bot.id]);

  if (latestId === null) return { status: "none" as const, rows: [], error: null };
  if (state === null) return { status: "loading" as const, rows: [], error: null };
  if (state.error) return { status: "error" as const, rows: [], error: state.error };
  return {
    status: "loaded" as const,
    rows: jobModels(state.runs, state.helperRuns, bot.connectionId),
    error: null,
  };
}

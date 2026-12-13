import type { Item, Run } from "@kivobot/contracts";
import { useEffect, useMemo, useState } from "react";
import { call } from "../client/rpc";
import { useAppStore } from "../state/store";

/** One run, its items, and its helper runs. Loads them once, then follows the events. */
export function useRun(runId: string | null) {
  const run = useAppStore((s) => (runId === null ? null : (s.runs[runId] ?? null)));
  const allItems = useAppStore((s) => s.items);
  const allRuns = useAppStore((s) => s.runs);
  const [loaded, setLoaded] = useState<{ run: Run; items: Item[]; helperRuns: Run[] } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (runId === null) return;
    let cancelled = false;
    call("runs.get", { id: runId })
      .then((result) => {
        if (!cancelled) setLoaded(result);
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [runId]);

  const items = useMemo(() => {
    if (runId === null) return [];
    const merged = new Map<string, Item>();
    for (const item of loaded?.items ?? []) merged.set(item.id, item);
    for (const item of Object.values(allItems)) if (item.runId === runId) merged.set(item.id, item);
    return [...merged.values()].sort(
      (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
    );
  }, [runId, loaded, allItems]);

  const helperRuns = useMemo(() => {
    if (runId === null) return [];
    const merged = new Map<string, Run>();
    for (const r of loaded?.helperRuns ?? []) merged.set(r.id, r);
    for (const r of Object.values(allRuns)) if (r.parentRunId === runId) merged.set(r.id, r);
    return [...merged.values()];
  }, [runId, loaded, allRuns]);

  return {
    run: run ?? loaded?.run ?? null,
    items,
    helperRuns,
    error,
    stop: () =>
      runId === null ? Promise.resolve({ ok: true as const }) : call("runs.stop", { id: runId }),
    runAgain: () =>
      runId === null ? Promise.reject(new Error("No run.")) : call("runs.runAgain", { id: runId }),
  };
}

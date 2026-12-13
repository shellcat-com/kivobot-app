import type { RpcResult, SearchHit, SearchIndexing } from "@kivobot/contracts";
import { useCallback, useEffect, useRef, useState } from "react";
import { call } from "../../client/rpc";
import { hasWordsToFind, queryParams, type SearchFilters } from "./logic";

// One search at a time (T38): it waits a moment after the last key, drops answers to older
// requests, and adds the next page on demand. While a new search runs, the old hits are
// gone, so no hit ever sits under words it does not match. A failed next page keeps the
// hits already loaded and says so below them.

/** How long typing must pause before a search goes out, in milliseconds. */
export const SEARCH_DELAY_MS = 150;

export type SearchState =
  | { state: "idle" }
  | { state: "loading" }
  | { state: "error"; reason: string }
  | {
      state: "ready";
      hits: SearchHit[];
      nextCursor: string | null;
      indexing: SearchIndexing | null;
      /** Words past the first 12, left out of the search. */
      ignoredTerms: number;
      loadingMore: boolean;
      /** Why the next page did not load, or null. */
      moreError: string | null;
    };

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useSearch(text: string, filters: SearchFilters) {
  const [result, setResult] = useState<SearchState>({ state: "idle" });
  const [tick, setTick] = useState(0);
  const seq = useRef(0);
  const query = text.trim();

  // biome-ignore lint/correctness/useExhaustiveDependencies: `tick` runs the same search again.
  useEffect(() => {
    seq.current += 1;
    const mine = seq.current;
    if (!hasWordsToFind(query)) {
      setResult({ state: "idle" });
      return;
    }
    setResult({ state: "loading" });
    const timer = setTimeout(() => {
      call("search.query", queryParams(query, filters, new Date()))
        .then((r: RpcResult<"search.query">) => {
          if (seq.current !== mine) return;
          setResult({ state: "ready", ...r, loadingMore: false, moreError: null });
        })
        .catch((error: unknown) => {
          if (seq.current !== mine) return;
          setResult({ state: "error", reason: reasonOf(error) });
        });
    }, SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [query, filters.botId, filters.kind, filters.when, tick]);

  const retry = useCallback(() => setTick((n) => n + 1), []);

  const loadMore = useCallback(() => {
    if (result.state !== "ready" || !result.nextCursor || result.loadingMore) return;
    const mine = seq.current;
    const before = result;
    setResult({ ...before, loadingMore: true, moreError: null });
    call("search.query", queryParams(query, filters, new Date(), before.nextCursor ?? undefined))
      .then((r) => {
        if (seq.current !== mine) return;
        setResult({
          state: "ready",
          hits: [...before.hits, ...r.hits],
          nextCursor: r.nextCursor,
          indexing: r.indexing,
          ignoredTerms: r.ignoredTerms,
          loadingMore: false,
          moreError: null,
        });
      })
      .catch((error: unknown) => {
        if (seq.current !== mine) return;
        setResult({ ...before, loadingMore: false, moreError: reasonOf(error) });
      });
  }, [result, query, filters]);

  return { result, retry, loadMore };
}

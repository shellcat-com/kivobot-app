import { LIMITS, type Run, type RunSummary } from "@kivobot/contracts";
import { useEffect, useMemo, useRef, useState } from "react";
import { call } from "../../client/rpc";
import { useAppStore } from "../../hooks";
import { type BoardModel, buildBoard } from "./model";

// The board's data: `runs.list` once when the board opens (and again after the page
// reconnects, since events may have been missed), then the events the store already
// receives. Nothing is stored for the board.

export type BoardStatus = "loading" | "error" | "ready";

interface Loaded {
  summaries: RunSummary[];
  /** The store's runs when the list arrived. */
  baseline: Record<string, Run>;
}

export function useBoardList(): {
  status: BoardStatus;
  loaded: Loaded | null;
  error: string | null;
  retry: () => void;
} {
  const connection = useAppStore((s) => s.connection);
  const ready = useAppStore((s) => s.ready);
  const online = connection === "open" && ready;
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  // Goes up each time the page comes back online, so the list loads again.
  const [epoch, setEpoch] = useState(0);
  const wasOnline = useRef(online);
  useEffect(() => {
    if (online && !wasOnline.current) setEpoch((n) => n + 1);
    wasOnline.current = online;
  }, [online]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt and epoch ask for a reload.
  useEffect(() => {
    if (!wasOnline.current) return;
    let cancelled = false;
    setError(null);
    call("runs.list", { limit: LIMITS.runsPage })
      .then((result) => {
        if (cancelled) return;
        setLoaded({ summaries: result.runs, baseline: useAppStore.getState().runs });
      })
      .catch((e: unknown) => {
        if (!cancelled) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      cancelled = true;
    };
  }, [attempt, epoch]);

  const status: BoardStatus = loaded ? "ready" : error ? "error" : "loading";
  return { status, loaded, error, retry: () => setAttempt((n) => n + 1) };
}

/** The current time, updated every `ms`. */
export function useNow(ms: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

/**
 * The board model from the list and the store. While the page has never loaded the list and
 * the daemon is unreachable, the runs the store knows are the last known state.
 */
export function useBoardModel(loaded: Loaded | null, offline: boolean): BoardModel {
  const runs = useAppStore((s) => s.runs);
  const bots = useAppStore((s) => s.bots);
  const approvals = useAppStore((s) => s.approvals);
  const questions = useAppStore((s) => s.questions);
  const items = useAppStore((s) => s.items);
  const routines = useAppStore((s) => s.routines);
  const timeZone = useAppStore((s) => s.settings?.timeZone ?? "UTC");
  // The day changes at most once a minute. Done today follows it.
  const now = useNow(60_000);
  return useMemo(
    () =>
      buildBoard({
        summaries: loaded?.summaries ?? (offline ? [] : null),
        baseline: loaded?.baseline ?? {},
        runs,
        bots,
        approvals,
        questions,
        items,
        routines,
        now,
        timeZone,
      }),
    [loaded, offline, runs, bots, approvals, questions, items, routines, now, timeZone],
  );
}

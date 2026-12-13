import type {
  MemoryScope,
  PermissionRule,
  Routine,
  RoutineRun,
  RpcParams,
  TeamExchange,
} from "@kivobot/contracts";
import { useCallback, useEffect, useMemo, useState } from "react";
import { call } from "../../../client/rpc";
import { RequestError } from "../../../client/socket";
import { useAppStore, useConnectionStatus, useMemory, useRoutines } from "../../../hooks";
import { fixtureMode, panelCall } from "./source";

// The panel's data. Views read through these, and these read through the app's hooks
// (useRoutines, useMemory, useRun) plus the fixture answers in source.ts.

/** A request's state, as each tab shows it: loading, error, or the data. */
export type Load<T> =
  | { state: "loading" }
  | { state: "error"; reason: string; retry: () => void }
  | { state: "ready"; data: T; reload: () => void };

function errorText(e: unknown): string {
  return e instanceof RequestError ? e.error.code : e instanceof Error ? e.message : String(e);
}

/** Loads with `fetch` when `deps` change, and again on `reload`. */
function useLoad<T>(fetch: (() => Promise<T>) | null, deps: unknown[]): Load<T> {
  const [tick, setTick] = useState(0);
  const [load, setLoad] = useState<
    { state: "loading" } | { state: "error"; reason: string } | { state: "ready"; data: T }
  >({ state: "loading" });
  const again = useCallback(() => setTick((n) => n + 1), []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: the caller names the deps.
  useEffect(() => {
    if (!fetch) return;
    let cancelled = false;
    fetch()
      .then((data) => {
        if (!cancelled) setLoad({ state: "ready", data });
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoad({ state: "error", reason: errorText(e) });
      });
    return () => {
      cancelled = true;
    };
  }, [...deps, tick]);

  if (load.state === "error") return { ...load, retry: again };
  if (load.state === "ready") return { ...load, reload: again };
  return load;
}

/** The page talks to the daemon. Without it the panel is read only (master plan 5.2). */
export function useOnline(): boolean {
  return useConnectionStatus().connection === "open";
}

/**
 * A bot's routines from `useRoutines`. While the daemon answers `not_implemented` and the
 * fixture flag is on, the fixture routines are loaded into the store instead.
 */
export function usePanelRoutines(botId: string): {
  routines: Routine[];
  loading: boolean;
  error: string | null;
  fixture: boolean;
} {
  const real = useRoutines(botId);
  const fixture = real.error === "not_implemented" && fixtureMode();
  const [fixtureLoaded, setFixtureLoaded] = useState(false);
  const [fixtureError, setFixtureError] = useState<string | null>(null);

  useEffect(() => {
    if (!fixture) return;
    panelCall("routines.list", { botId })
      .then((r) => {
        useAppStore.getState().routinesLoaded(r.routines);
        setFixtureLoaded(true);
      })
      .catch((e: unknown) => setFixtureError(errorText(e)));
  }, [fixture, botId]);

  // `useRoutines` starts with loading false and turns it on in an effect. Until a load has
  // run once, the list is not known to be empty.
  const [sawLoad, setSawLoad] = useState(false);
  useEffect(() => {
    if (real.loading) setSawLoad(true);
  }, [real.loading]);

  const routines = useMemo(
    () => [...real.routines].sort((a, b) => a.name.localeCompare(b.name)),
    [real.routines],
  );
  if (fixture) {
    return { routines, loading: !fixtureLoaded && !fixtureError, error: fixtureError, fixture };
  }
  const loading = real.loading || (!sawLoad && real.error === null);
  return { routines, loading, error: real.error, fixture: false };
}

/** The last ten firings of a routine. `version` reloads it, such as after Run now. */
export function useRoutineHistory(routineId: string, version: unknown): Load<RoutineRun[]> {
  return useLoad(
    () => panelCall("routines.history", { routineId }).then((r) => r.runs.slice(0, 10)),
    [routineId, version],
  );
}

/** Routine actions. Each resolves with the daemon's answer or rejects with its error. */
export const routineActions = {
  create: (params: RpcParams<"routines.create">) => panelCall("routines.create", params),
  update: (params: RpcParams<"routines.update">) => panelCall("routines.update", params),
  remove: (id: string) => panelCall("routines.delete", { id }),
  runNow: (id: string) => panelCall("routines.runNow", { id }),
};

export interface MemoryFile {
  content: string;
  path: string;
  updatedAt: string | null;
}

/**
 * A memory file from `useMemory`, or from the fixtures while the daemon answers
 * `not_implemented` and the fixture flag is on. It reloads when `memory.updated` names it.
 */
export function usePanelMemory(
  scope: MemoryScope,
  botId: string,
): {
  file: MemoryFile | null;
  error: string | null;
  save: (content: string) => Promise<{ updatedAt: string }>;
} {
  const id = scope === "bot" ? botId : undefined;
  const real = useMemory(scope, id);
  const fixture = real.error === "not_implemented" && fixtureMode();
  const key = scope === "user" ? "user" : `bot:${botId}`;
  const version = useAppStore((s) => s.memoryVersion[key] ?? 0);
  const [fx, setFx] = useState<{ file: MemoryFile | null; error: string | null }>({
    file: null,
    error: null,
  });

  useEffect(() => {
    if (!fixture) return;
    let cancelled = false;
    void version;
    panelCall("memory.get", { scope, ...(id === undefined ? {} : { botId: id }) })
      .then((file) => {
        if (!cancelled) setFx({ file, error: null });
      })
      .catch((e: unknown) => {
        if (!cancelled) setFx({ file: null, error: errorText(e) });
      });
    return () => {
      cancelled = true;
    };
  }, [fixture, scope, id, version]);

  const save = useCallback(
    (content: string) =>
      panelCall("memory.set", { scope, content, ...(id === undefined ? {} : { botId: id }) }),
    [scope, id],
  );

  if (fixture) return { ...fx, save };
  return { file: real.file, error: real.error, save };
}

/** The bot's recent exchanges with other bots (`team.log`). */
export function useTeamLog(botId: string): Load<TeamExchange[]> {
  return useLoad(() => panelCall("team.log", { botId }).then((r) => r.exchanges), [botId]);
}

/**
 * The bot's saved permission rules. They reload when one of the bot's cards is decided,
 * since Always allow on a card saves a rule.
 */
export function useRules(
  botId: string,
): Load<PermissionRule[]> & { remove: (id: string) => Promise<void> } {
  const decided = useAppStore((s) => {
    let n = 0;
    for (const a of Object.values(s.approvals))
      if (a.botId === botId && a.status !== "pending") n++;
    return n;
  });
  const load = useLoad(() => call("rules.list", { botId }).then((r) => r.rules), [botId, decided]);
  const reload = load.state === "ready" ? load.reload : load.state === "error" ? load.retry : null;
  return {
    ...load,
    remove: async (id: string) => {
      await call("rules.delete", { id });
      reload?.();
    },
  };
}

/**
 * The bot's current or last run (not a helper's). The page's own runs and the open chat's
 * items come first. After a reload the page may hold neither, so it asks `runs.list` once.
 */
export function useLatestRunId(botId: string): { runId: string | null; loading: boolean } {
  const local = useAppStore((s) => {
    let best: { id: string; at: string } | null = null;
    for (const run of Object.values(s.runs)) {
      if (run.botId !== botId || run.parentRunId !== null) continue;
      if (!best || run.queuedAt > best.at) best = { id: run.id, at: run.queuedAt };
    }
    const ids = s.chats[botId]?.ids ?? [];
    for (let i = ids.length - 1; i >= 0; i--) {
      const item = s.items[ids[i] as string];
      if (!item || item.runId === null || item.fromHelper) continue;
      if (!best || item.createdAt > best.at) best = { id: item.runId, at: item.createdAt };
      break;
    }
    return best?.id ?? null;
  });
  const chatLoaded = useAppStore((s) => s.chats[botId]?.loaded ?? false);
  const [remote, setRemote] = useState<{ botId: string; runId: string | null } | null>(null);

  useEffect(() => {
    if (local !== null || chatLoaded) return;
    let cancelled = false;
    call("runs.list", { limit: 200 })
      .then((r) => {
        const mine = r.runs.find((s) => s.botId === botId && s.run.parentRunId === null);
        if (!cancelled) setRemote({ botId, runId: mine?.run.id ?? null });
      })
      .catch(() => {
        if (!cancelled) setRemote({ botId, runId: null });
      });
    return () => {
      cancelled = true;
    };
  }, [local, chatLoaded, botId]);

  if (local !== null) return { runId: local, loading: false };
  if (chatLoaded) return { runId: null, loading: false };
  if (remote?.botId === botId) return { runId: remote.runId, loading: false };
  return { runId: null, loading: true };
}

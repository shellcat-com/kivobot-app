import type {
  AppInfo,
  AppToolInfo,
  AppToolLevel,
  Bot,
  RpcParams,
  RpcResult,
} from "@kivobot/contracts";
import { useCallback, useEffect, useMemo, useState } from "react";
import { create } from "zustand";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useAppStore, useConnectionStatus } from "../../hooks";
import { nextAllowed, safeSignInUrl, usesToken } from "./catalog";
import { appsCall, errorText } from "./data/source";
import { appsUi, dropFinishedSignIns } from "./ui";

// The Apps screens' data. Apps come from `apps.list` once, then `app.updated` events keep
// them current in the page's store. Views read through these hooks and call the actions
// below; they hold no protocol logic.

type LoadStatus = "idle" | "loading" | "ready" | "error";

const useLoad = create<{ status: LoadStatus; error: string | null }>()(() => ({
  status: "idle",
  error: null,
}));

let inFlight: Promise<void> | null = null;

/** Loads the apps into the store. A second call while one runs waits for the same one. */
export function loadApps(): Promise<void> {
  if (inFlight) return inFlight;
  const first = useLoad.getState().status !== "ready";
  if (first) useLoad.setState({ status: "loading", error: null });
  inFlight = appsCall("apps.list", {})
    .then((r) => {
      useAppStore.setState({ apps: Object.fromEntries(r.apps.map((a) => [a.id, a])) });
      useLoad.setState({ status: "ready", error: null });
    })
    .catch((e: unknown) => {
      // A failed refresh keeps the list the page already has.
      if (first) useLoad.setState({ status: "error", error: errorText(e) });
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

/** For tests. */
export function resetAppsLoad(status: LoadStatus = "idle", error: string | null = null): void {
  inFlight = null;
  useLoad.setState({ status, error });
  // A static render reads the initial state.
  Object.assign(useLoad.getInitialState(), { status, error });
}

/** The page talks to the daemon. Without it the Apps screens are read only (master plan 5.2). */
export function useOnline(): boolean {
  return useConnectionStatus().connection === "open";
}

export interface AppsState {
  apps: AppInfo[];
  status: LoadStatus;
  error: string | null;
  retry: () => void;
}

/**
 * Every app, by name. `refresh` asks the daemon again on mount, as the dialog does when it
 * opens; otherwise the list loads once per page.
 */
export function useApps(options: { refresh?: boolean } = {}): AppsState {
  const record = useAppStore((s) => s.apps);
  const { status, error } = useLoad();
  const online = useOnline();
  const refresh = options.refresh ?? false;

  useEffect(() => {
    if (!online) return;
    if (refresh || useLoad.getState().status !== "ready") void loadApps();
  }, [online, refresh]);

  const apps = useMemo(
    () => Object.values(record).sort((a, b) => a.name.localeCompare(b.name)),
    [record],
  );
  const shown: LoadStatus = status === "idle" ? "loading" : status;
  return { apps, status: shown, error, retry: () => void loadApps() };
}

export function useApp(appId: string | null): AppInfo | null {
  return useAppStore((s) => (appId === null ? null : (s.apps[appId] ?? null)));
}

export type ToolsLoad =
  | { status: "loading" }
  | { status: "error"; error: string; retry: () => void }
  | { status: "ready"; tools: AppToolInfo[] };

/** An app's tools with their levels. Loads again when the app's state changes. */
export function useAppTools(app: AppInfo): {
  load: ToolsLoad;
  setLevel: (tool: string, level: AppToolLevel) => Promise<void>;
} {
  const [tick, setTick] = useState(0);
  const [load, setLoad] = useState<ToolsLoad>({ status: "loading" });
  const online = useOnline();
  const retry = useCallback(() => setTick((n) => n + 1), []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: tick reloads on Retry.
  useEffect(() => {
    if (!online) return;
    let cancelled = false;
    appsCall("apps.tools", { appId: app.id })
      .then((r) => {
        if (!cancelled) setLoad({ status: "ready", tools: r.tools });
      })
      .catch((e: unknown) => {
        if (!cancelled) setLoad({ status: "error", error: errorText(e), retry });
      });
    return () => {
      cancelled = true;
    };
  }, [app.id, app.state, online, tick, retry]);

  const setLevel = useCallback(
    async (tool: string, level: AppToolLevel) => {
      const saved = await appsCall("apps.setToolLevel", { appId: app.id, tool, level });
      setLoad((current) =>
        current.status === "ready"
          ? {
              status: "ready",
              tools: current.tools.map((x) => (x.name === saved.name ? saved : x)),
            }
          : current,
      );
    },
    [app.id],
  );

  return { load, setLevel };
}

function putApp(app: AppInfo): void {
  useAppStore.setState((s) => ({ apps: { ...s.apps, [app.id]: app } }));
}

// An app that connects, fails, or is cancelled drops its sign-in address, however the
// change reached the store (an `app.updated` event, or an answer to a request).
useAppStore.subscribe((s) => dropFinishedSignIns(s.apps));

/**
 * Connect: Connecting shows at once, the app's own sign-in page opens in the browser, and
 * the row turns Connected when `app.updated` arrives. A failure is kept for the row and the
 * detail view until the next try. Resolves true when the request went through.
 *
 * Call it straight from the click. For an app that signs in on a page, an empty tab opens
 * before the request, while the click still counts, so the browser does not block it; the
 * sign-in page loads in that tab when the answer arrives.
 */
export async function connectApp(app: AppInfo, token?: string): Promise<boolean> {
  const ui = appsUi();
  ui.setFailure(app.id, null);
  const tab = token === undefined && app.kind === "online" && !usesToken(app) ? blankTab() : null;
  try {
    const result = await appsCall("apps.connect", {
      appId: app.id,
      ...(token === undefined ? {} : { token }),
    });
    putApp(result.app);
    if (!result.signInUrl) {
      tab?.close();
      return true;
    }
    const safe = safeSignInUrl(result.signInUrl);
    if (!safe) {
      tab?.close();
      ui.setFailure(app.id, t("apps.detail.signInUnsafe"));
      return false;
    }
    if (result.app.state === "connecting") ui.setSignIn(app.id, safe);
    openSignIn(safe, tab);
    return true;
  } catch (e) {
    tab?.close();
    ui.setFailure(app.id, errorText(e));
    return false;
  }
}

/** An empty tab, opened inside a click. It cannot reach back into this page. */
function blankTab(): Window | null {
  let tab: Window | null = null;
  try {
    tab = globalThis.open?.("about:blank", "_blank") ?? null;
    if (tab) tab.opener = null;
  } catch {
    // A blocked window: the detail view offers the sign-in page again.
  }
  return tab;
}

/**
 * Opens a sign-in page in a browser tab: in `tab` when one was opened in the click, else in
 * a new one. Any address that is not https is refused. Returns false when it was refused.
 */
export function openSignIn(url: string, tab: Window | null = null): boolean {
  const safe = safeSignInUrl(url);
  if (!safe) {
    tab?.close();
    return false;
  }
  if (tab) {
    // A tab the user already closed stays closed.
    if (!tab.closed) tab.location.replace(safe);
    return true;
  }
  globalThis.open?.(safe, "_blank", "noopener,noreferrer");
  return true;
}

/** Cancel while connecting: the app goes back to Connect. */
export async function cancelConnect(app: AppInfo): Promise<void> {
  await appsCall("apps.disconnect", { appId: app.id });
  appsUi().setSignIn(app.id, null);
  putApp({ ...app, state: "not_connected", error: null });
}

export async function disconnectApp(app: AppInfo): Promise<void> {
  await appsCall("apps.disconnect", { appId: app.id });
  appsUi().setSignIn(app.id, null);
  appsUi().setFailure(app.id, null);
  putApp({ ...app, state: "not_connected", error: null, connectedAt: null });
}

/** Removes a custom connector. `app.removed` drops it too; the page does not wait for it. */
export async function removeCustomApp(app: AppInfo): Promise<void> {
  await appsCall("apps.removeCustom", { appId: app.id });
  useAppStore.setState((s) => {
    const { [app.id]: _gone, ...rest } = s.apps;
    return { apps: rest };
  });
}

export async function addCustomApp(params: RpcParams<"apps.addCustom">): Promise<AppInfo> {
  const app = await appsCall("apps.addCustom", params);
  putApp(app);
  return app;
}

/** One page of the official MCP registry, through the daemon (T45). */
export function searchRegistry(
  query: string,
  cursor?: string,
): Promise<RpcResult<"apps.registrySearch">> {
  return appsCall("apps.registrySearch", { query, ...(cursor ? { cursor } : {}) });
}

/** Saves or clears the client id the user registered with an app (T45). */
export async function saveClientId(app: AppInfo, clientId: string | null): Promise<AppInfo> {
  const next = await appsCall("apps.setClientId", { appId: app.id, clientId });
  putApp(next);
  return next;
}

/** KivoBot's client file: its address, whether a sign-in server can read it, and the file. */
export function loadClientFile(): Promise<RpcResult<"apps.clientFile">> {
  return appsCall("apps.clientFile", {});
}

/** Sets the address where the user publishes KivoBot's client file, or clears it. */
export async function saveClientFileUrl(url: string | null): Promise<void> {
  await call("app.setSettings", { oauthClientFileUrl: url });
}

/** Switches one app on or off for one bot (`bots.update` with `allowedAppIds`). */
export async function setBotApp(
  bot: Bot,
  appId: string,
  on: boolean,
  linked: readonly string[],
): Promise<void> {
  await call("bots.update", { id: bot.id, allowedAppIds: nextAllowed(bot, appId, on, linked) });
}

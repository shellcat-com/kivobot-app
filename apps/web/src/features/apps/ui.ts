import { useEffect, useId } from "react";
import { create } from "zustand";
import { ALL } from "./catalog";

// View state for the Apps dialog: whether it is open, which view shows, the search, and the
// sign-in pages that were opened. Anything can open it: the Apps button, the palette, a
// Connect card in the chat, or a bot's details.

/** What the custom connector form starts with when it opens from a registry server (T45). */
export interface CustomPrefill {
  name: string;
  url: string;
  /** The registry server's name, sent with the connector so the daemon reads its logo. */
  registryName: string;
  /** The server asks for a token in its Authorization header. */
  needsToken: boolean;
}

export type AppsView =
  | { kind: "list" }
  | { kind: "detail"; appId: string }
  | { kind: "custom"; prefill?: CustomPrefill }
  /** Find more apps: the official MCP registry (T45). */
  | { kind: "registry" };

interface AppsUi {
  open: boolean;
  view: AppsView;
  query: string;
  category: string;
  /** The sign-in page of each app that is connecting, so the detail view can offer it again. */
  signIn: Record<string, string>;
  /** The reason the last connect of each app failed, until the next try. */
  failures: Record<string, string>;
  /** Mounted components that can draw the dialog. The first one draws it. */
  hosts: string[];
  openApps(view?: AppsView): void;
  close(): void;
  setView(view: AppsView): void;
  setQuery(query: string): void;
  setCategory(category: string): void;
  setSignIn(appId: string, url: string | null): void;
  setFailure(appId: string, reason: string | null): void;
}

function without<T>(map: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _gone, ...rest } = map;
  return rest;
}

export const useAppsUi = create<AppsUi>()((set) => ({
  open: false,
  view: { kind: "list" },
  query: "",
  category: ALL,
  signIn: {},
  failures: {},
  hosts: [],
  openApps: (view = { kind: "list" }) => set({ open: true, view }),
  close: () => set({ open: false }),
  setView: (view) => set({ view }),
  setQuery: (query) => set({ query }),
  setCategory: (category) => set({ category }),
  setSignIn: (appId, url) =>
    set((s) => ({ signIn: url ? { ...s.signIn, [appId]: url } : without(s.signIn, appId) })),
  setFailure: (appId, reason) =>
    set((s) => ({
      failures: reason ? { ...s.failures, [appId]: reason } : without(s.failures, appId),
    })),
}));

/**
 * Forgets the sign-in address of every app that is no longer connecting. The address
 * carries the sign-in's one-time state, so it is kept only while "Open the sign-in page
 * again" can use it.
 */
export function dropFinishedSignIns(apps: Record<string, { state: string } | undefined>): void {
  const { signIn } = useAppsUi.getState();
  const stale = Object.keys(signIn).filter((id) => apps[id]?.state !== "connecting");
  if (stale.length === 0) return;
  useAppsUi.setState((s) => ({
    signIn: Object.fromEntries(Object.entries(s.signIn).filter(([id]) => !stale.includes(id))),
  }));
}

export function appsUi(): AppsUi {
  return useAppsUi.getState();
}

/** Opens the dialog. A new open starts on the list with an empty search. */
export function openApps(view: AppsView = { kind: "list" }): void {
  useAppsUi.setState({ query: "", category: ALL });
  useAppsUi.getState().openApps(view);
}

/**
 * True for the one mounted component that draws the dialog. The Apps button sits in the
 * sidebar and in the bottom bar, and a Connect card can be open with neither, so each of
 * them offers to draw it and the first one mounted does.
 */
export function useDialogHost(): boolean {
  const id = useId();
  useEffect(() => {
    useAppsUi.setState((s) => ({ hosts: [...s.hosts, id] }));
    return () => useAppsUi.setState((s) => ({ hosts: s.hosts.filter((h) => h !== id) }));
  }, [id]);
  return useAppsUi((s) => s.hosts[0] === id);
}

/** For tests. */
export function resetAppsUi(): void {
  useAppsUi.setState({
    open: false,
    view: { kind: "list" },
    query: "",
    category: ALL,
    signIn: {},
    failures: {},
    hosts: [],
  });
}

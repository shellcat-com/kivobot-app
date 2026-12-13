import { afterEach, describe, expect, test } from "bun:test";
import { openSignIn } from "../apps/useApps";
import type { Badge, KivoNotification, Notifier } from "../notify";
import {
  DESKTOP_EVENT,
  type DesktopDeps,
  externalHref,
  installDesktop,
  routeLinksToBrowser,
  SELF_TEST_BOT,
  SELF_TEST_SIGN_IN,
  type TauriInternals,
  tauriInternals,
} from "./index";

// The Mac app's side of the notify seam (T36), with a fake Tauri bridge.

function fakeTauri(answers: Record<string, unknown> = {}) {
  const calls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
  const tauri: TauriInternals = {
    invoke: async (cmd, args) => {
      calls.push(args === undefined ? { cmd } : { cmd, args });
      return answers[cmd] ?? null;
    },
  };
  return { tauri, calls };
}

function fakeScope() {
  const target = new EventTarget();
  return {
    target,
    send: (detail: unknown) => target.dispatchEvent(new CustomEvent(DESKTOP_EVENT, { detail })),
  };
}

function fakeDeps() {
  const state = {
    notifier: null as Notifier | null,
    badge: null as Badge | null,
    settingsOpened: 0,
    badges: [] as number[],
    notified: [] as KivoNotification[],
  };
  const deps: DesktopDeps = {
    registerNotifier: (impl) => {
      state.notifier = impl;
    },
    registerBadge: (impl) => {
      state.badge = impl;
    },
    notify: async (n) => {
      state.notified.push(n);
      return state.notifier ? state.notifier(n) : false;
    },
    setBadge: (count) => {
      state.badges.push(count);
      state.badge?.(count);
    },
    openSettings: () => {
      state.settingsOpened++;
    },
  };
  return { state, deps };
}

describe("tauriInternals", () => {
  test("finds the bridge only when Tauri put one on the page", () => {
    expect(tauriInternals({})).toBeNull();
    expect(tauriInternals({ __TAURI_INTERNALS__: {} })).toBeNull();
    const invoke = async () => null;
    expect(tauriInternals({ __TAURI_INTERNALS__: { invoke } })?.invoke).toBe(invoke);
  });
});

describe("installDesktop", () => {
  test("in a browser tab nothing is registered", () => {
    const { target } = fakeScope();
    const { state, deps } = fakeDeps();
    expect(installDesktop(target, deps, null)).toBe(false);
    expect(state.notifier).toBeNull();
    expect(state.badge).toBeNull();
  });

  test("in the app, notifications and the badge go to the native commands", async () => {
    const { target } = fakeScope();
    const { tauri, calls } = fakeTauri({ desktop_notify: true });
    const { state, deps } = fakeDeps();
    expect(installDesktop(target, deps, tauri)).toBe(true);
    expect(calls).toEqual([{ cmd: "desktop_ready" }]);

    const shown = await state.notifier?.({
      kind: "failed",
      botId: "b1",
      title: "Kivo",
      body: "The run failed.",
    });
    expect(shown).toBe(true);
    state.badge?.(3);
    expect(calls.slice(1)).toEqual([
      {
        cmd: "desktop_notify",
        args: {
          notification: { kind: "failed", botId: "b1", title: "Kivo", body: "The run failed." },
        },
      },
      { cmd: "desktop_set_badge", args: { count: 3 } },
    ]);
  });

  test("a notification the app could not show reports false", async () => {
    const { target } = fakeScope();
    const { tauri } = fakeTauri({ desktop_notify: false });
    const { state, deps } = fakeDeps();
    installDesktop(target, deps, tauri);
    const shown = await state.notifier?.({ kind: "finished", botId: "b", title: "t", body: "b" });
    expect(shown).toBe(false);
  });

  test("the menu's Settings item opens Settings", () => {
    const scope = fakeScope();
    const { tauri } = fakeTauri();
    const { state, deps } = fakeDeps();
    installDesktop(scope.target, deps, tauri);
    scope.send("settings");
    scope.send("something else");
    expect(state.settingsOpened).toBe(1);
  });

  test("the self-test sends a needs-you notification, sets the badge, opens a sign-in link, and reports back", async () => {
    const scope = fakeScope();
    const { tauri, calls } = fakeTauri({ desktop_notify: true, desktop_open_external: true });
    const { state, deps } = fakeDeps();
    installDesktop(scope.target, deps, tauri);
    scope.send("selftest");
    await Bun.sleep(400);
    expect(state.notified).toHaveLength(1);
    expect(state.notified[0]?.kind).toBe("needs-you");
    expect(state.notified[0]?.botId).toBe(SELF_TEST_BOT);
    expect(state.notified[0]?.title).toBe("A bot needs you");
    expect(state.badges).toEqual([1]);
    expect(calls.map((c) => c.cmd)).toEqual([
      "desktop_ready",
      "desktop_notify",
      "desktop_set_badge",
      "desktop_open_external",
      "desktop_self_test_result",
    ]);
    expect(calls[3]?.args).toEqual({ url: SELF_TEST_SIGN_IN });
    expect(calls.at(-1)?.args).toEqual({ notified: true });
  });
});

// ---- links (T36 fix round) ----

const PAGE = "http://127.0.0.1:47460/";

function linkScope() {
  const handlers = new Map<string, Array<(event: Event) => void>>();
  const scope = {
    location: { href: PAGE },
    open: undefined as unknown,
    addEventListener(type: string, listener: (event: Event) => void) {
      handlers.set(type, [...(handlers.get(type) ?? []), listener]);
    },
  };
  const opened: string[] = [];
  routeLinksToBrowser(scope, async (url) => {
    opened.push(url);
    return true;
  });
  const open = scope.open as (url?: string, target?: string, features?: string) => Window | null;
  const click = (
    href: string | null,
    options: { target?: string; metaKey?: boolean; button?: number; type?: string } = {},
  ) => {
    let prevented = false;
    const anchor = { target: options.target ?? "", getAttribute: () => href };
    const event = {
      target: { closest: () => (href === null ? null : anchor) },
      metaKey: options.metaKey ?? false,
      ctrlKey: false,
      shiftKey: false,
      button: options.button ?? 0,
      defaultPrevented: false,
      preventDefault() {
        prevented = true;
      },
    } as unknown as Event;
    for (const handler of handlers.get(options.type ?? "click") ?? []) handler(event);
    return prevented;
  };
  return { open, opened, click };
}

const realOpen = globalThis.open;
afterEach(() => {
  globalThis.open = realOpen;
});

describe("links inside the app go to the system browser", () => {
  test("app sign-in: a blank tab opened in the click, then the sign-in address", () => {
    const { open, opened } = linkScope();
    globalThis.open = open as typeof globalThis.open;
    // What useApps' blankTab does inside the click.
    const tab = globalThis.open("about:blank", "_blank");
    expect(tab).not.toBeNull();
    if (tab) tab.opener = null;
    // Later, once the daemon answers with the address.
    expect(openSignIn("https://accounts.example.com/authorize?state=s", tab)).toBe(true);
    expect(opened).toEqual(["https://accounts.example.com/authorize?state=s"]);
  });

  test("app sign-in without a tab opens the address directly", () => {
    const { open, opened } = linkScope();
    globalThis.open = open as typeof globalThis.open;
    expect(openSignIn("https://accounts.example.com/authorize")).toBe(true);
    expect(opened).toEqual(["https://accounts.example.com/authorize"]);
  });

  test("a sign-in that fails closes the tab, and nothing opens", () => {
    const { open, opened } = linkScope();
    const tab = open("about:blank", "_blank");
    tab?.close();
    tab?.location.replace("https://accounts.example.com/late");
    expect(opened).toEqual([]);
  });

  test("window.open takes only http, https, and mailto", () => {
    const { open, opened } = linkScope();
    expect(open("https://example.com/a")).not.toBeNull();
    expect(open("mailto:someone@example.com")).not.toBeNull();
    expect(open("javascript:alert(1)")).toBeNull();
    expect(open("file:///etc/hosts")).toBeNull();
    open("about:blank")?.location.replace("x-apple.systempreferences:com.apple.preference");
    expect(opened).toEqual(["https://example.com/a", "mailto:someone@example.com"]);
  });

  test("target=_blank links and Cmd or middle clicks go to the browser; plain links stay", () => {
    const { click, opened } = linkScope();
    expect(click("https://example.com/doc", { target: "_blank" })).toBe(true);
    expect(click("https://example.com/cmd", { metaKey: true })).toBe(true);
    expect(click("https://example.com/middle", { button: 1, type: "auxclick" })).toBe(true);
    // A same-window link is left to the window, which sends other sites to the browser too.
    expect(click("https://example.com/plain")).toBe(false);
    expect(click("javascript:void(0)", { target: "_blank" })).toBe(false);
    expect(click(null, { target: "_blank" })).toBe(false);
    expect(opened).toEqual([
      "https://example.com/doc",
      "https://example.com/cmd",
      "https://example.com/middle",
    ]);
  });

  test("externalHref resolves against the page and keeps only web and mail addresses", () => {
    expect(externalHref("/x", PAGE)).toBe("http://127.0.0.1:47460/x");
    expect(externalHref("HTTPS://Example.com", PAGE)).toBe("https://example.com/");
    expect(externalHref("data:text/html,hi", PAGE)).toBeNull();
    expect(externalHref(undefined, PAGE)).toBeNull();
  });
});

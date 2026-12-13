import { t } from "../../copy/en";
import type { Badge, KivoNotification, Notifier } from "../notify";

// The page inside the Mac app (T36). The app is a Tauri window that loads the daemon's own
// address. Tauri puts `__TAURI_INTERNALS__` on the page; through it the page calls the app's
// commands (apps/desktop/src-tauri/src/commands.rs). Nothing here runs in a browser tab.
//
// The app talks back with a window event, `kivobot:desktop`, whose detail names an action:
// "settings" from the menu's Settings item, "selftest" when the app was started with
// KIVOBOT_DESKTOP_SELFTEST=1 to prove notifications and the badge end to end.

export const DESKTOP_EVENT = "kivobot:desktop";

export interface TauriInternals {
  invoke(cmd: string, args?: Record<string, unknown>): Promise<unknown>;
}

/** The app's bridge, or null in a browser tab. */
export function tauriInternals(scope: object = globalThis): TauriInternals | null {
  const internals = (scope as { __TAURI_INTERNALS__?: Partial<TauriInternals> })
    .__TAURI_INTERNALS__;
  return typeof internals?.invoke === "function" ? (internals as TauriInternals) : null;
}

export function nativeNotifier(tauri: TauriInternals): Notifier {
  return async (n) => {
    const shown = await tauri.invoke("desktop_notify", {
      notification: { kind: n.kind, botId: n.botId, title: n.title, body: n.body },
    });
    return shown === true;
  };
}

export function nativeBadge(tauri: TauriInternals): Badge {
  return (count) => {
    void tauri.invoke("desktop_set_badge", { count }).catch(() => undefined);
  };
}

export const SELF_TEST_BOT = "desktop-self-test";

export function selfTestNotification(): KivoNotification {
  return {
    kind: "needs-you",
    botId: SELF_TEST_BOT,
    title: t("desktop.selfTest.title"),
    body: t("desktop.selfTest.body"),
  };
}

export interface DesktopDeps {
  registerNotifier(impl: Notifier): void;
  registerBadge(impl: Badge): void;
  notify(n: KivoNotification): Promise<boolean>;
  setBadge(count: number): void;
  openSettings(): void;
}

interface EventScope {
  addEventListener(type: string, listener: (event: Event) => void): void;
}

/** Where a link goes when it leaves the app. */
export type OpenExternal = (url: string) => Promise<boolean>;

const EXTERNAL_SCHEME = /^(https?|mailto):$/;

/** The full address when it may go to the system browser (http, https, mailto), else null. */
export function externalHref(raw: unknown, base: string): string | null {
  if (typeof raw !== "string" && !(raw instanceof URL)) return null;
  try {
    const url = new URL(String(raw), base);
    return EXTERNAL_SCHEME.test(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

export function nativeOpenExternal(tauri: TauriInternals): OpenExternal {
  return async (url) => {
    const opened = await tauri.invoke("desktop_open_external", { url }).catch(() => false);
    return opened === true;
  };
}

/**
 * What `window.open` returns inside the app: a stand-in for the tab a browser would make.
 * Giving it an address opens that address in the system browser. App sign-in uses this: it
 * opens a blank tab inside the click, then sets the sign-in address once it has it.
 */
export function browserTab(openExternal: OpenExternal, base: string): Window {
  const send = (raw: unknown) => {
    if (tab.closed) return;
    const href = externalHref(raw, base);
    if (href !== null) void openExternal(href);
  };
  const tab = {
    closed: false,
    opener: null as unknown,
    close() {
      tab.closed = true;
    },
    focus() {},
    blur() {},
    location: {
      replace: send,
      assign: send,
      get href() {
        return "about:blank";
      },
      set href(value: string) {
        send(value);
      },
    },
  };
  return tab as unknown as Window;
}

interface LinkScope extends EventScope {
  location?: { href: string };
}

/**
 * Inside the app, `window.open` and links that would open a new window (target=_blank, or a
 * click with Cmd, Ctrl, Shift, or the middle button) go to the system browser. The window
 * itself never opens a second window.
 */
export function routeLinksToBrowser(scope: LinkScope & object, openExternal: OpenExternal): void {
  const base = () => scope.location?.href ?? "http://127.0.0.1/";
  (scope as { open?: unknown }).open = (url?: string | URL): Window | null => {
    const raw = url === undefined ? "" : String(url);
    if (raw === "" || raw === "about:blank") return browserTab(openExternal, base());
    const href = externalHref(raw, base());
    if (href === null) return null;
    void openExternal(href);
    return browserTab(openExternal, base());
  };
  const onClick = (event: Event) => {
    const click = event as MouseEvent;
    if (click.defaultPrevented) return;
    const target = click.target as { closest?: (selector: string) => Element | null } | null;
    const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null | undefined;
    if (!anchor) return;
    const newWindow =
      anchor.target === "_blank" ||
      click.metaKey ||
      click.ctrlKey ||
      click.shiftKey ||
      click.button === 1;
    if (!newWindow) return;
    const href = externalHref(anchor.getAttribute("href"), base());
    if (href === null) return;
    click.preventDefault();
    void openExternal(href);
  };
  scope.addEventListener("click", onClick);
  scope.addEventListener("auxclick", onClick);
}

/**
 * Swaps in the native notifier and badge, sends new windows to the system browser, and
 * answers the app's menu. False in a browser tab, where nothing changes.
 */
export function installDesktop(
  scope: EventScope & object,
  deps: DesktopDeps,
  tauri: TauriInternals | null = tauriInternals(scope),
): boolean {
  if (tauri === null) return false;
  deps.registerNotifier(nativeNotifier(tauri));
  deps.registerBadge(nativeBadge(tauri));
  routeLinksToBrowser(scope, nativeOpenExternal(tauri));
  scope.addEventListener(DESKTOP_EVENT, (event) => {
    const action = (event as CustomEvent<unknown>).detail;
    if (action === "settings") deps.openSettings();
    if (action === "selftest") void runSelfTest(tauri, deps, scope);
  });
  // Tells the app the page is up, so it can show the window and run the self-test.
  void tauri.invoke("desktop_ready").catch(() => undefined);
  return true;
}

export const SELF_TEST_SIGN_IN = "https://example.com/kivobot-self-test/sign-in";
export const SELF_TEST_LINK = "https://example.com/kivobot-self-test/link";

/**
 * A pretend "needs you" through the same path a real one takes, then the two ways a page
 * opens a link in a new window: a blank tab given an address later (app sign-in), and a
 * target=_blank link. Then the result to the app.
 */
export async function runSelfTest(
  tauri: TauriInternals,
  deps: DesktopDeps,
  scope: object = globalThis,
): Promise<void> {
  const notified = await deps.notify(selfTestNotification());
  deps.setBadge(1);
  const open = (scope as { open?: (url: string, target: string) => Window | null }).open;
  open?.("about:blank", "_blank")?.location.replace(SELF_TEST_SIGN_IN);
  if (typeof document !== "undefined" && scope === globalThis) {
    const link = document.createElement("a");
    link.href = SELF_TEST_LINK;
    link.target = "_blank";
    link.textContent = "self-test";
    document.body.append(link);
    link.click();
    link.remove();
  }
  // Let the link calls reach the app before the result does.
  await new Promise((resolve) => setTimeout(resolve, 300));
  await tauri.invoke("desktop_self_test_result", { notified }).catch(() => undefined);
}

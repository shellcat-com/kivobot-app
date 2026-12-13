import type { NotificationPrefs } from "@kivobot/contracts";
import { useAppStore } from "../../state/store";
import { useShell } from "../shell/store";

// Notifications and the "needs you" count (M2, T35). The seam between T35 and T36: the page
// sends through `notify` and `setBadge`. In a browser they use the Notification API and the
// tab title. The Mac app (T36) swaps in native ones with `registerNotifier` and
// `registerBadge`.

export type NotifyKind = "finished" | "needs-you" | "failed";

export interface NotifyMessage {
  kind: NotifyKind;
  botId: string;
  title: string;
  body: string;
}

export type Notifier = (n: NotifyMessage) => Promise<boolean>;
export type Badge = (count: number) => void;

const PREF: Record<NotifyKind, keyof NotificationPrefs> = {
  finished: "finished",
  "needs-you": "needsYou",
  failed: "failed",
};

/** What the browser allows: "granted", "denied", "default" (not asked yet), or "unsupported". */
export type PermissionState = NotificationPermission | "unsupported";

function browserNotification(): typeof Notification | null {
  return typeof globalThis.Notification === "function" ? globalThis.Notification : null;
}

export function permissionState(): PermissionState {
  return browserNotification()?.permission ?? "unsupported";
}

/**
 * Asks the browser for permission, once, when the user turns a notification on or sends a
 * test. Never on load. Resolves to the state after asking.
 */
export async function requestPermission(): Promise<PermissionState> {
  // In the Mac app (T36) macOS shows the notifications; the browser is never asked.
  if (custom) return permissionState();
  const N = browserNotification();
  if (!N) return "unsupported";
  if (N.permission !== "default") return N.permission;
  try {
    return await N.requestPermission();
  } catch {
    return N.permission;
  }
}

/** Clicking a notification brings the window forward on that bot's chat. */
function openBot(botId: string): void {
  try {
    window.focus();
  } catch {
    // Some browsers refuse; the chat still opens.
  }
  if (useAppStore.getState().bots[botId]) useShell.getState().openBot(botId);
}

const browserNotifier: Notifier = async (n) => {
  const N = browserNotification();
  if (N?.permission !== "granted") return false;
  try {
    const shown = new N(n.title, { body: n.body, tag: `${n.kind}:${n.botId}` });
    shown.onclick = () => {
      openBot(n.botId);
      shown.close();
    };
    return true;
  } catch {
    // Some browsers allow notifications only from a service worker.
    return false;
  }
};

const TITLE_PREFIX = /^\(\d+\) /;

const titleBadge: Badge = (count) => {
  if (typeof document === "undefined") return;
  const base = document.title.replace(TITLE_PREFIX, "");
  document.title = count > 0 ? `(${count}) ${base}` : base;
};

let notifier: Notifier = browserNotifier;
let badge: Badge = titleBadge;
let custom = false;
let lastCount = 0;

/** The Mac app (T36) sends notifications its own way. */
export function registerNotifier(impl: Notifier): void {
  notifier = impl;
  custom = true;
}

/** The Mac app (T36) shows the count on the Dock icon. The current count is shown at once. */
export function registerBadge(impl: Badge): void {
  badge = impl;
  impl(lastCount);
}

/** True once the Mac app has put in its own notifier, so the browser's permission is moot. */
export function hasNativeNotifier(): boolean {
  return custom;
}

/** Shows how many bots need the user: "(2) KivoBot" in a tab, a Dock badge in the Mac app. */
export function setBadge(count: number): void {
  lastCount = Math.max(0, Math.floor(count));
  badge(lastCount);
}

/** True while the user is looking at that bot's chat, in a window that has focus. */
export function lookingAt(botId: string): boolean {
  if (typeof document === "undefined") return false;
  const visible = document.visibilityState === "visible" && document.hasFocus();
  if (!visible) return false;
  const shell = useShell.getState();
  return shell.selectedBotId === botId && !shell.boardOpen && !shell.settingsOpen;
}

/**
 * Sends a notification when the user has that kind turned on in Settings, and is not
 * looking at that bot's chat already. Resolves to whether one was shown.
 */
export async function notify(n: NotifyMessage): Promise<boolean> {
  const prefs = useAppStore.getState().settings?.notifications;
  if (!prefs?.[PREF[n.kind]]) return false;
  if (lookingAt(n.botId)) return false;
  try {
    return await notifier(n);
  } catch {
    return false;
  }
}

/** "Send a test" in Settings: skips the switches and the focus check. */
export async function notifyTest(n: NotifyMessage): Promise<boolean> {
  try {
    return await notifier(n);
  } catch {
    return false;
  }
}

/** For tests: back to the browser's notifier and the tab title. */
export function resetNotifyForTests(): void {
  notifier = browserNotifier;
  badge = titleBadge;
  custom = false;
  lastCount = 0;
}

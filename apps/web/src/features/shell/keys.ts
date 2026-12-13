import type { ShortcutOverrides } from "@kivobot/contracts";
import { detectPlatform, formatShortcut, type Platform } from "@kivobot/ui";
import { useEffect, useRef } from "react";
import type { CopyKey } from "../../copy/en";
import { useAppStore } from "../../state/store";

// Shortcuts (master plan 8.6). Code names the main modifier `mod`: Cmd on macOS, Ctrl on
// Windows and Linux. Each system prints them its own way (⌘K or Ctrl+K).
//
// The user can change them in Settings, Keyboard shortcuts (T35). `SHORTCUTS` holds the
// defaults; Settings keeps only the ones the user changed. Code that prints a shortcut passes
// its default keys to `shortcutText` or `userKeys`, which give back the user's keys.

export const SHORTCUTS = {
  palette: "mod+k",
  newBot: "mod+n",
  switchBot: "mod+1",
  stop: "mod+.",
  panel: "mod+i",
  board: "mod+b",
  settings: "mod+,",
  shortcuts: "mod+/",
  sidebar: "mod+\\",
  /** A second way to fold the roster: ⌘\ is taken by 1Password and hard to type on some layouts. */
  sidebarAlt: "mod+shift+s",
  sendNow: "mod+enter",
  handOff: "mod+shift+h",
  jumpToCard: "mod+shift+j",
  /** Opens the palette straight at the search across chats (T38). */
  searchChats: "mod+shift+f",
} as const;

export type ShortcutName = keyof typeof SHORTCUTS;
export type ShortcutKeys = Record<ShortcutName, string>;

export type ShortcutGroup = "general" | "bots" | "chat";

export interface ShortcutRow {
  name: ShortcutName;
  group: ShortcutGroup;
  label: CopyKey;
  /**
   * Cannot be changed: mod+1 to mod+9 are a range, and mod+Enter belongs to Enter in the
   * message box.
   */
  fixed?: boolean;
}

/** Every named shortcut, in the order Settings and the shortcuts dialog list them. */
export const SHORTCUT_ROWS: ShortcutRow[] = [
  { name: "palette", group: "general", label: "shell.keys.palette" },
  { name: "searchChats", group: "general", label: "search.shortcut" },
  { name: "settings", group: "general", label: "shell.keys.settings" },
  { name: "shortcuts", group: "general", label: "shell.keys.shortcuts" },
  { name: "sidebar", group: "general", label: "shell.keys.sidebar" },
  { name: "sidebarAlt", group: "general", label: "shortcuts.sidebarAlt" },
  { name: "board", group: "general", label: "shell.keys.board" },
  { name: "newBot", group: "bots", label: "shell.keys.newBot" },
  { name: "switchBot", group: "bots", label: "shell.keys.switchBot", fixed: true },
  { name: "panel", group: "bots", label: "shell.keys.panel" },
  { name: "handOff", group: "bots", label: "shell.keys.handOff" },
  { name: "stop", group: "chat", label: "shell.keys.stop" },
  { name: "jumpToCard", group: "chat", label: "shell.keys.jumpToCard" },
  { name: "sendNow", group: "chat", label: "shell.keys.sendNow", fixed: true },
];

/** Keys that are not named shortcuts and never change: the message box and closing. */
export const FIXED_KEYS: Array<{ keys: string; label: CopyKey; group: ShortcutGroup }> = [
  { keys: "enter", label: "shell.keys.send", group: "chat" },
  { keys: "shift+enter", label: "shell.keys.newLine", group: "chat" },
  { keys: "esc", label: "shell.keys.close", group: "general" },
];

const NAMES = Object.keys(SHORTCUTS) as ShortcutName[];

function isName(name: string): name is ShortcutName {
  return Object.hasOwn(SHORTCUTS, name);
}

/**
 * The keys in force: the defaults, with the user's changes on top. A stored change that
 * would be refused today (no Cmd or Ctrl, a browser key, or keys another shortcut has) is
 * dropped and that shortcut keeps its default, so a bad map can never break typing.
 */
export function effectiveKeys(overrides?: ShortcutOverrides | null): ShortcutKeys {
  const out = { ...SHORTCUTS } as ShortcutKeys;
  const changed = new Set<ShortcutName>();
  for (const [name, keys] of Object.entries(overrides ?? {})) {
    const row = SHORTCUT_ROWS.find((r) => r.name === name);
    if (!isName(name) || row?.fixed) continue;
    out[name] = normalizeKeys(keys);
    changed.add(name);
  }
  // Putting one back can clash with another change, so repeat until nothing clashes.
  const rounds = changed.size;
  for (let round = 0; round <= rounds; round++) {
    const bad = [...changed].find((name) => problemIn(name, out[name], out) !== null);
    if (bad === undefined) break;
    out[bad] = SHORTCUTS[bad];
    changed.delete(bad);
  }
  return out;
}

/** The keys in force now, read from the store. For key handlers outside React. */
export function currentKeys(): ShortcutKeys {
  return effectiveKeys(useAppStore.getState().settings?.shortcuts);
}

export function shortcutKeys(name: ShortcutName): string {
  return currentKeys()[name];
}

/** The keys in force, kept current while the user changes them. */
export function useShortcutKeys(): ShortcutKeys {
  const overrides = useAppStore((s) => s.settings?.shortcuts);
  return effectiveKeys(overrides);
}

/**
 * The user's keys for the shortcut whose default is `keys`. Keys that are no shortcut's
 * default come back as they are.
 */
export function userKeys(keys: string): string {
  const name = NAMES.find((n) => SHORTCUTS[n] === keys);
  return name ? shortcutKeys(name) : keys;
}

// ---- printing ----

const KEY_WORDS: Record<string, string> = {
  arrowup: "↑",
  arrowdown: "↓",
  arrowleft: "←",
  arrowright: "→",
  space: "Space",
  backspace: "Backspace",
  delete: "Delete",
  home: "Home",
  end: "End",
  pageup: "Page Up",
  pagedown: "Page Down",
};

function printable(keys: string): string {
  return keys
    .split("+")
    .map((part) => KEY_WORDS[part] ?? (/^f\d{1,2}$/.test(part) ? part.toUpperCase() : part))
    .join("+");
}

/** Prints a shortcut, with the user's keys when `keys` is a shortcut's default. */
export function shortcutText(keys: string, platform?: Platform): string {
  return formatShortcut(printable(userKeys(keys)), platform);
}

/** Prints exact keys, as they are, the way this system prints them. */
export function keysText(keys: string, platform?: Platform): string {
  return formatShortcut(printable(keys), platform);
}

// ---- matching ----

type KeyEvent = Pick<KeyboardEvent, "key" | "metaKey" | "ctrlKey" | "altKey" | "shiftKey"> & {
  code?: string;
};

/** True when the main modifier alone is held (Cmd on a Mac, Ctrl elsewhere). */
export function isMod(
  event: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey">,
  platform: Platform,
): boolean {
  if (event.altKey) return false;
  return platform === "mac" ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

const MODIFIERS = ["mod", "ctrl", "alt", "shift"] as const;
type Modifier = (typeof MODIFIERS)[number];

interface ParsedKeys {
  mods: Set<Modifier>;
  key: string;
}

export function parseKeys(keys: string): ParsedKeys {
  const parts = keys.toLowerCase().split("+");
  // "mod+\\" splits fine; a key that is "+" itself is not allowed (the contracts refuse it).
  const key = parts.pop() ?? "";
  const mods = new Set(
    parts.filter((p): p is Modifier => (MODIFIERS as readonly string[]).includes(p)),
  );
  return { mods, key };
}

/** Modifiers in one order, so two spellings of the same keys compare equal. */
export function normalizeKeys(keys: string): string {
  const { mods, key } = parseKeys(keys);
  return [...MODIFIERS.filter((m) => mods.has(m)), key].join("+");
}

const CODE_KEYS: Record<string, string> = {
  Backslash: "\\",
  Slash: "/",
  Period: ".",
  Comma: ",",
  Semicolon: ";",
  Quote: "'",
  BracketLeft: "[",
  BracketRight: "]",
  Minus: "-",
  Equal: "=",
  Backquote: "`",
  Enter: "enter",
  NumpadEnter: "enter",
  Space: "space",
  Backspace: "backspace",
  Delete: "delete",
  ArrowUp: "arrowup",
  ArrowDown: "arrowdown",
  ArrowLeft: "arrowleft",
  ArrowRight: "arrowright",
  Home: "home",
  End: "end",
  PageUp: "pageup",
  PageDown: "pagedown",
};

/** The key's name from its place on the keyboard, the same on every layout and with Alt held. */
export function codeKey(code: string | undefined): string | null {
  if (!code) return null;
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter?.[1]) return letter[1].toLowerCase();
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(code);
  if (digit?.[1]) return digit[1];
  if (/^F\d{1,2}$/.test(code)) return code.toLowerCase();
  return CODE_KEYS[code] ?? null;
}

const EVENT_KEYS: Record<string, string> = {
  " ": "space",
  escape: "esc",
};

/** True when a key press is exactly these keys. */
export function matchesKeys(event: KeyEvent, keys: string, platform: Platform): boolean {
  const want = parseKeys(keys);
  const mod = want.mods.has("mod");
  const ctrl = want.mods.has("ctrl");
  if (platform === "mac") {
    if (event.metaKey !== mod || event.ctrlKey !== ctrl) return false;
  } else if (event.metaKey || event.ctrlKey !== (mod || ctrl)) return false;
  if (event.altKey !== want.mods.has("alt") || event.shiftKey !== want.mods.has("shift"))
    return false;
  const typed = event.key.toLowerCase();
  if ((EVENT_KEYS[typed] ?? typed) === want.key) return true;
  // With Alt or Shift held the key prints another character (⌥H is ˙, ⇧/ is ?): go by place.
  const changed = event.altKey || event.shiftKey || !/^[\x20-\x7e]$/.test(event.key);
  return changed && codeKey(event.code) === want.key;
}

/**
 * The keys a press makes, for recording a new shortcut, or null while only modifiers are
 * held. Tab, Escape, and keys with no name are not recorded.
 */
export function keysFromEvent(event: KeyEvent, platform: Platform): string | null {
  if (["Meta", "Control", "Alt", "Shift", "Tab", "Escape", "CapsLock"].includes(event.key))
    return null;
  const typed = event.key.toLowerCase();
  const plain = /^[a-z0-9`\-=[\]\\;',./]$/.test(typed) ? typed : null;
  const key =
    (event.altKey || event.shiftKey ? codeKey(event.code) : null) ??
    plain ??
    codeKey(event.code) ??
    null;
  if (!key) return null;
  const mods: Modifier[] = [];
  if (platform === "mac") {
    if (event.metaKey) mods.push("mod");
    if (event.ctrlKey) mods.push("ctrl");
  } else if (event.ctrlKey) mods.push("mod");
  if (event.altKey) mods.push("alt");
  if (event.shiftKey) mods.push("shift");
  return normalizeKeys([...mods, key].join("+"));
}

/** Keys the browser or the Mac keep for themselves: copy, paste, close the tab, quit. */
const RESERVED = new Set([
  "mod+a",
  "mod+c",
  "mod+v",
  "mod+x",
  "mod+z",
  "mod+shift+z",
  "mod+q",
  "mod+w",
  "mod+t",
  "mod+r",
  "mod+l",
  "mod+h",
  "mod+m",
  "mod+f",
  "mod+p",
  "mod+s",
]);

export type KeysProblem =
  | { kind: "needsModifier" }
  | { kind: "reserved" }
  | { kind: "taken"; by: ShortcutName | "fixed"; label: CopyKey };

/**
 * Why `keys` cannot be the new keys of `name`, or null when they can. Keys without Cmd or
 * Ctrl (⌥ and Shift alone type characters on a Mac), another shortcut's keys, mod+1 to
 * mod+9, the message box's keys, and the browser's own keys are refused. Changing a shortcut
 * back to its own keys is always fine.
 */
export function keysProblem(
  name: ShortcutName,
  keys: string,
  overrides?: ShortcutOverrides | null,
): KeysProblem | null {
  return problemIn(name, normalizeKeys(keys), effectiveKeys(overrides));
}

function problemIn(name: ShortcutName, want: string, current: ShortcutKeys): KeysProblem | null {
  const { mods } = parseKeys(want);
  if (!mods.has("mod") && !mods.has("ctrl")) return { kind: "needsModifier" };
  for (const other of SHORTCUT_ROWS) {
    if (other.name === name) continue;
    if (current[other.name] === want) return { kind: "taken", by: other.name, label: other.label };
  }
  if (name !== "switchBot" && /^mod\+[1-9]$/.test(want))
    return { kind: "taken", by: "switchBot", label: "shell.keys.switchBot" };
  for (const fixed of FIXED_KEYS) {
    if (normalizeKeys(fixed.keys) === want)
      return { kind: "taken", by: "fixed", label: fixed.label };
  }
  if (RESERVED.has(want)) return { kind: "reserved" };
  return null;
}

/**
 * The overrides after giving `name` new keys: keys equal to the default drop the entry, so
 * Settings keeps only what the user changed.
 */
export function withKeys(
  overrides: ShortcutOverrides | null | undefined,
  name: ShortcutName,
  keys: string | null,
): ShortcutOverrides {
  const next = { ...(overrides ?? {}) };
  delete next[name];
  if (keys !== null && normalizeKeys(keys) !== SHORTCUTS[name]) next[name] = normalizeKeys(keys);
  return next;
}

// ---- the shell's keys ----

export type ShellKeyAction =
  | { kind: "palette" }
  | { kind: "searchChats" }
  | { kind: "newBot" }
  | { kind: "switchBot"; index: number }
  | { kind: "stop" }
  | { kind: "panel" }
  | { kind: "board" }
  | { kind: "settings" }
  | { kind: "shortcuts" }
  | { kind: "sidebar" };

const SHELL_NAMES = [
  "palette",
  "searchChats",
  "newBot",
  "stop",
  "panel",
  "board",
  "settings",
  "shortcuts",
] as const;

/** Which shell action a key press asks for, or null. Pure, so it is easy to test. */
export function shellKeyAction(
  event: KeyEvent,
  platform: Platform,
  keys: ShortcutKeys = SHORTCUTS,
): ShellKeyAction | null {
  const sidebar =
    keys.sidebar === SHORTCUTS.sidebar
      ? backslashKey(event, platform)
      : matchesKeys(event, keys.sidebar, platform);
  if (sidebar || matchesKeys(event, keys.sidebarAlt, platform)) return { kind: "sidebar" };
  for (const name of SHELL_NAMES) {
    if (matchesKeys(event, keys[name], platform)) return { kind: name };
  }
  if (isMod(event, platform) && !event.shiftKey && /^[1-9]$/.test(event.key))
    return { kind: "switchBot", index: Number(event.key) - 1 };
  return null;
}

/**
 * The default sidebar shortcut, mod+\, matched by the key's place (`code`), not the
 * character, so it works on layouts where the key prints something else. Some layouts
 * (German, French, Nordic) need Alt to type a backslash: a typed backslash counts with Alt
 * held, but Alt on the backslash key itself does not.
 */
function backslashKey(event: KeyEvent, platform: Platform): boolean {
  const mod =
    platform === "mac" ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  if (!mod) return false;
  // By place only with no other modifier: mod+Alt+\ is a different shortcut.
  if (event.code === "Backslash" && !event.shiftKey && !event.altKey) return true;
  // A typed backslash counts with any modifiers, for layouts that need Alt or Shift for it.
  return event.key === "\\";
}

/**
 * Whether a shortcut may run now. None before the app is ready and first run is done.
 * While a dialog is open, only the palette's toggle and the search across chats.
 */
export function shortcutAllowed(
  action: ShellKeyAction,
  app: { ready: boolean; onboardingDone: boolean; dialogOpen: boolean },
): boolean {
  if (!app.ready || !app.onboardingDone) return false;
  return !app.dialogOpen || action.kind === "palette" || action.kind === "searchChats";
}

/** While true, key presses go to the shortcut recorder in Settings and nothing else. */
let recording = false;

export function setRecording(on: boolean): void {
  recording = on;
}

export function isRecording(): boolean {
  return recording;
}

/** Listens on the window for the shell's shortcuts. The latest handler always runs. */
export function useShellKeys(handler: (action: ShellKeyAction) => boolean): void {
  const ref = useRef(handler);
  ref.current = handler;
  useEffect(() => {
    const platform = detectPlatform();
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || recording) return;
      const action = shellKeyAction(event, platform, currentKeys());
      if (action && ref.current(action)) event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

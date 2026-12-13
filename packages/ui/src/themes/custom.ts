// Custom themes (T27): a theme made from two colours, a VS Code theme read into our twelve
// tokens, the readability check and its Fix, the custom CSS sanitiser, and the list of
// custom themes that applyAppearance looks a theme up in.
//
// Plain TypeScript with no React, so the daemon uses it too (`@kivobot/ui/custom-theme`).

import { contrast, luminance, mix, parseHex } from "./color.ts";
import {
  BASE_TOKENS,
  type BaseToken,
  BOT_BODIES,
  type Scheme,
  THEMES,
  type TokenSet,
} from "./data.ts";
import { BOT_SOFT_AMOUNT, type ContrastPair, contrastPairsForSet, setTokens } from "./derive.ts";

/** The parts of a custom theme this file needs. Same fields as `CustomTheme` in contracts. */
export interface CustomThemeLike {
  id: string;
  name: string;
  scheme: Scheme;
  colors: TokenSet;
  css: string;
}

export const CUSTOM_PREFIX = "custom-";
/** Custom CSS limit, in characters. Same as THEME_LIMITS.css in contracts. */
export const CUSTOM_CSS_LIMIT = 20_480;
export const THEME_NAME_LIMIT = 60;

/** The theme reference a setting holds for a custom theme. */
export function customRef(id: string): string {
  return `${CUSTOM_PREFIX}${id}`;
}

/** The custom theme id inside a reference, or null for a built-in theme. */
export function customIdOf(ref: string): string | null {
  if (!ref.startsWith(CUSTOM_PREFIX)) return null;
  const id = ref.slice(CUSTOM_PREFIX.length);
  return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null;
}

// ---- colours ----

const WHITE = "#ffffff";
const BLACK = "#000000";

/** `#abc`, `#aabbcc`, `#aabbccdd`, and `#abcd` as `#aabbcc`, or null. Alpha is dropped. */
export function normalizeHex(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const v = value.trim().toLowerCase();
  let m = /^#([0-9a-f]{3,4})$/.exec(v);
  if (m?.[1]) {
    const [r, g, b] = m[1];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(v);
  return m?.[1] ? `#${m[1]}` : null;
}

/** Alpha of a `#rgba` or `#rrggbbaa` colour, 0 to 1. Other colours are opaque. */
function alphaOf(value: string): number {
  const v = value.trim().toLowerCase();
  const short = /^#[0-9a-f]{3}([0-9a-f])$/.exec(v);
  if (short?.[1]) return Number.parseInt(short[1] + short[1], 16) / 255;
  const long = /^#[0-9a-f]{6}([0-9a-f]{2})$/.exec(v);
  if (long?.[1]) return Number.parseInt(long[1], 16) / 255;
  return 1;
}

/** A colour with alpha laid over `under`, as it would show on screen. */
function over(value: unknown, under: string): string | null {
  const hex = normalizeHex(value);
  if (!hex || typeof value !== "string") return null;
  const a = alphaOf(value);
  return a >= 1 ? hex : mix(hex, under, a);
}

/** Light or dark, from how bright the window colour is. */
export function schemeFor(bg: string): Scheme {
  return luminance(bg) > 0.18 ? "light" : "dark";
}

/** Moves `color` toward white or black, whichever is further from `from`, until `ok` holds. */
function nudge(color: string, from: string, ok: (c: string) => boolean): string {
  if (ok(color)) return color;
  const target = luminance(from) > 0.18 ? BLACK : WHITE;
  for (let step = 1; step <= 50; step++) {
    const candidate = mix(target, color, step / 50);
    if (ok(candidate)) return candidate;
  }
  return mix(target, color, 1);
}

/** Every surface a text colour must read on. */
function surfacesOf(set: Pick<TokenSet, "bg" | "surface-1" | "surface-2" | "surface-3">): string[] {
  return [set.bg, set["surface-1"], set["surface-2"], set["surface-3"]];
}

const passesOn = (surfaces: string[], min: number) => (c: string) =>
  surfaces.every((s) => contrast(c, s) >= min);

// ---- a theme from two colours ----

/**
 * The twelve tokens of a theme made from a window colour and an accent.
 *
 * - Surfaces step away from the window by small mixes with white (dark) or black (light),
 *   the way the built-in themes do. In light, the panel (`surface-1`) is paper white.
 * - Text is near white or near black, carrying a trace of the accent so it sits in the theme.
 * - Muted and faint text start as mixes of text into the window and are moved toward text
 *   only as far as they need to read on every surface.
 * - Success, warning, and danger start from the Kivo theme's and are moved the same way.
 * - The accent is the user's. The readability check says if it needs a Fix.
 */
export function deriveTheme(input: { bg: string; accent: string; scheme: Scheme }): TokenSet {
  const bg = normalizeHex(input.bg) ?? (input.scheme === "dark" ? "#131a24" : "#f4f6f8");
  const accent = normalizeHex(input.accent) ?? THEMES.kivo[input.scheme].accent;
  const dark = input.scheme === "dark";
  const step = dark ? WHITE : BLACK;
  const surfaces = dark
    ? {
        "surface-1": mix(step, bg, 0.035),
        "surface-2": mix(step, bg, 0.07),
        "surface-3": mix(step, bg, 0.12),
        border: mix(step, bg, 0.17),
      }
    : {
        "surface-1": mix(WHITE, bg, 0.7),
        "surface-2": mix(step, bg, 0.03),
        "surface-3": mix(step, bg, 0.07),
        border: mix(step, bg, 0.13),
      };
  // Text also sits on each bot's message tint, which is mixed into surface-2.
  const tints = Object.values(BOT_BODIES[input.scheme]).map((body) =>
    mix(body, surfaces["surface-2"], BOT_SOFT_AMOUNT),
  );
  const all = [...surfacesOf({ bg, ...surfaces }), ...tints];
  const text = nudge(
    dark ? mix(accent, "#f4f6f8", 0.06) : mix(accent, "#12161c", 0.08),
    bg,
    passesOn(all, 7),
  );
  const muted = nudge(mix(text, bg, 0.7), bg, passesOn(all, 4.6));
  const faint = nudge(mix(text, bg, 0.6), bg, passesOn(all, 4.55));
  const states = THEMES.kivo[input.scheme];
  const front = surfacesOf({ bg, ...surfaces });
  return {
    bg,
    ...surfaces,
    text,
    "text-muted": muted,
    "text-faint": faint,
    accent,
    success: nudge(states.success, bg, passesOn(front, 4.55)),
    warning: nudge(states.warning, bg, passesOn(front, 4.55)),
    danger: nudge(states.danger, bg, passesOn(front, 4.55)),
  };
}

// ---- the readability check ----

/** The contrast pairs of derive.ts for a token set. */
export function readability(set: TokenSet, scheme: Scheme): ContrastPair[] {
  return contrastPairsForSet(set, scheme);
}

/** Pairs below their minimum. Empty means easy to read. */
export function failingPairs(set: TokenSet, scheme: Scheme): ContrastPair[] {
  return readability(set, scheme).filter((p) => p.ratio < p.min);
}

/** The base token a failing pair is fixed by moving, and which colour it must move away from. */
function culprit(pair: ContrastPair): BaseToken | null {
  const base = (name: string): BaseToken | null =>
    (BASE_TOKENS as readonly string[]).includes(name) ? (name as BaseToken) : null;
  if (pair.fg === "ink-on-fill") return base(pair.bg);
  if (pair.fg === "border-control") return "text-faint";
  return base(pair.fg);
}

/**
 * Moves each failing colour just far enough that its pairs pass: text and state colours
 * away from the surfaces, the accent away from the window and from the text on it. Tokens
 * that already pass are left alone. Gives up after a few rounds; what still fails is shown.
 */
export function fixReadability(set: TokenSet, scheme: Scheme): TokenSet {
  let next = { ...set };
  for (let round = 0; round < 6; round++) {
    const failing = failingPairs(next, scheme);
    if (failing.length === 0) break;
    const tokens = new Set(failing.map(culprit).filter((t): t is BaseToken => t !== null));
    if (tokens.size === 0) break;
    for (const token of tokens) {
      const current = next;
      const ok = (c: string) =>
        failingPairs({ ...current, [token]: c }, scheme).every((p) => culprit(p) !== token);
      next = { ...next, [token]: nudge(next[token], next.bg, ok) };
    }
  }
  return next;
}

/** Token values written onto the root for a custom theme, as for a built-in one. */
export function customTokens(theme: Pick<CustomThemeLike, "colors" | "scheme">) {
  return setTokens(theme.colors, theme.scheme);
}

// ---- the list applyAppearance looks custom themes up in ----

let registry = new Map<string, CustomThemeLike>();

/** Replaces the custom themes the page knows. Call applyAppearance afterwards to repaint. */
export function setCustomThemes(themes: CustomThemeLike[]): void {
  registry = new Map(themes.map((t) => [customRef(t.id), t]));
}

/** Adds or replaces one, such as the draft the editor previews. */
export function putCustomTheme(theme: CustomThemeLike): void {
  registry.set(customRef(theme.id), theme);
}

export function removeCustomTheme(id: string): void {
  registry.delete(customRef(id));
}

/** The custom theme a reference names, when the page knows it. */
export function findCustomTheme(ref: string): CustomThemeLike | null {
  return registry.get(ref) ?? null;
}

// ---- VS Code themes ----

type Json = Record<string, unknown>;

function isObject(value: unknown): value is Json {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The first key whose value is a colour, laid over `under`. */
function pick(colors: Json, keys: string[], under: string): string | null {
  for (const key of keys) {
    const value = over(colors[key], under);
    if (value) return value;
  }
  return null;
}

/** The VS Code keys each token is read from, in order. A token with none is derived. */
export const VSCODE_KEYS: Record<BaseToken, string[]> = {
  bg: ["editor.background"],
  "surface-1": ["sideBar.background", "activityBar.background", "panel.background"],
  "surface-2": [
    "editorWidget.background",
    "editorGroupHeader.tabsBackground",
    "tab.inactiveBackground",
    "dropdown.background",
  ],
  "surface-3": ["input.background", "list.hoverBackground", "editor.lineHighlightBackground"],
  border: [
    "panel.border",
    "editorGroup.border",
    "sideBar.border",
    "widget.border",
    "contrastBorder",
  ],
  text: ["editor.foreground", "foreground"],
  "text-muted": ["descriptionForeground", "sideBar.foreground", "tab.inactiveForeground"],
  "text-faint": ["editorLineNumber.activeForeground", "editorLineNumber.foreground"],
  accent: [
    "focusBorder",
    "button.background",
    "textLink.foreground",
    "activityBarBadge.background",
  ],
  success: ["gitDecoration.addedResourceForeground", "terminal.ansiGreen"],
  warning: ["editorWarning.foreground", "list.warningForeground", "terminal.ansiYellow"],
  danger: ["editorError.foreground", "errorForeground", "terminal.ansiRed"],
};

/**
 * A VS Code colour theme as our twelve tokens. `editor.background` is the window,
 * `sideBar.background` the panel, `focusBorder` or `button.background` the accent, and so on
 * (VSCODE_KEYS). Colours with alpha are laid over the window. A missing key is derived
 * from the window and the accent the same way a theme made from two colours is.
 */
export function fromVsCodeTheme(
  json: unknown,
  fallbackName: string,
): { name: string; scheme: Scheme; colors: TokenSet } {
  if (!isObject(json)) throw new Error("This file is not a theme.");
  const colors = isObject(json.colors) ? json.colors : {};
  const type = typeof json.type === "string" ? json.type.toLowerCase() : "";
  const declared: Scheme | null =
    type === "light" || type === "hclight" || type === "vs" || type === "hc-light"
      ? "light"
      : type === "dark" || type === "hc" || type === "hc-black" || type === "vs-dark"
        ? "dark"
        : null;
  const rawBg = normalizeHex(colors["editor.background"]);
  const scheme: Scheme = declared ?? (rawBg ? schemeFor(rawBg) : "dark");
  const bg = rawBg ?? (scheme === "dark" ? "#1e1e1e" : "#ffffff");
  // The first accent key that stands out from the window. Some themes use a quiet grey for
  // focusBorder; then button.background or a link colour is the theme's real accent.
  const accents = VSCODE_KEYS.accent
    .map((key) => over(colors[key], bg))
    .filter((c): c is string => c !== null);
  const accent =
    accents.find((c) => contrast(c, bg) >= 2.2) ?? accents[0] ?? THEMES.kivo[scheme].accent;
  const derived = deriveTheme({ bg, accent, scheme });
  const out = { ...derived };
  for (const token of BASE_TOKENS) {
    if (token === "bg" || token === "accent") continue;
    const found = pick(colors, VSCODE_KEYS[token], bg);
    if (found) out[token] = found;
  }
  const name =
    typeof json.name === "string" && json.name.trim() !== "" ? json.name.trim() : fallbackName;
  return { name: name.slice(0, THEME_NAME_LIMIT), scheme, colors: out };
}

/** A VS Code theme file: has `colors` with VS Code keys, or `tokenColors`, or a `type`. */
export function looksLikeVsCodeTheme(json: unknown): boolean {
  if (!isObject(json)) return false;
  if (Array.isArray(json.tokenColors) || typeof json.tokenColors === "string") return true;
  if (isObject(json.colors)) return Object.keys(json.colors).some((k) => k.includes("."));
  return false;
}

// ---- JSON with comments ----

/**
 * Parses JSON that may have `//` and block comments and trailing commas, as VS Code theme
 * files often do. Throws on anything else that is not JSON.
 */
export function parseJsonc(text: string): unknown {
  let out = "";
  let i = 0;
  const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (ch === '"') {
      let j = i + 1;
      while (j < n && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (ch === "/" && text[i + 1] === "/") {
      while (i < n && text[i] !== "\n") i++;
    } else if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? n : end + 2;
    } else {
      out += ch;
      i++;
    }
  }
  // Trailing commas, outside strings: strings are matched first and kept as they are.
  const clean = out.replace(/"(?:[^"\\]|\\.)*"|,(\s*[}\]])/g, (m, close?: string) =>
    close === undefined ? m : close,
  );
  return JSON.parse(clean.replace(/^﻿/, ""));
}

// ---- KivoBot theme files ----

/** The `.kivotheme.json` format version. */
export const KIVOTHEME_VERSION = 1;

export interface KivoThemeFile {
  kivotheme: number;
  name: string;
  scheme: Scheme;
  colors: TokenSet;
  css: string;
}

export function toKivoThemeFile(
  theme: Pick<CustomThemeLike, "name" | "scheme" | "colors" | "css">,
) {
  const colors = {} as TokenSet;
  for (const token of BASE_TOKENS) colors[token] = theme.colors[token];
  const file: KivoThemeFile = {
    kivotheme: KIVOTHEME_VERSION,
    name: theme.name,
    scheme: theme.scheme,
    colors,
    css: theme.css,
  };
  return `${JSON.stringify(file, null, 2)}\n`;
}

/** A file name for an export: the theme's name in plain letters, then `.kivotheme.json`. */
export function exportFileName(name: string): string {
  const base = name
    .trim()
    .replace(/[^A-Za-z0-9 _-]+/g, "")
    .replace(/\s+/g, "-")
    .slice(0, 60);
  return `${base || "theme"}.kivotheme.json`;
}

export interface ParsedTheme {
  name: string;
  scheme: Scheme;
  colors: TokenSet;
  css: string;
  kind: "kivobot" | "vscode";
}

/**
 * Reads a KivoBot theme file or a VS Code colour theme, as text. Missing colours are
 * derived. Throws an Error with a plain message when the text is not a theme.
 */
export function parseThemeText(text: string, fallbackName = "Imported theme"): ParsedTheme {
  let json: unknown;
  try {
    json = parseJsonc(text);
  } catch {
    throw new Error("This is not valid JSON, so it can't be read as a theme.");
  }
  if (!isObject(json)) throw new Error("This file is not a theme.");
  if ("kivotheme" in json || (isObject(json.colors) && "surface-1" in json.colors)) {
    const colors = isObject(json.colors) ? json.colors : {};
    const rawBg = normalizeHex(colors.bg);
    if (!rawBg) throw new Error("This theme has no background colour (colors.bg).");
    const scheme: Scheme =
      json.scheme === "light" || json.scheme === "dark" ? json.scheme : schemeFor(rawBg);
    const accent = normalizeHex(colors.accent) ?? THEMES.kivo[scheme].accent;
    const derived = deriveTheme({ bg: rawBg, accent, scheme });
    for (const token of BASE_TOKENS) {
      const value = normalizeHex(colors[token]);
      if (value) derived[token] = value;
    }
    const name =
      typeof json.name === "string" && json.name.trim() !== "" ? json.name.trim() : fallbackName;
    const css = typeof json.css === "string" ? json.css.slice(0, CUSTOM_CSS_LIMIT) : "";
    return {
      name: name.slice(0, THEME_NAME_LIMIT),
      scheme,
      colors: derived,
      css,
      kind: "kivobot",
    };
  }
  if (looksLikeVsCodeTheme(json)) {
    return { ...fromVsCodeTheme(json, fallbackName), css: "", kind: "vscode" };
  }
  throw new Error("This file is not a theme.");
}

// ---- custom CSS ----

export interface SanitizedCss {
  css: string;
  /** What was taken out, in plain words, for the editor to show. */
  removed: string[];
  /** Set when the CSS cannot be used at all. */
  error: string | null;
}

/**
 * CSS functions that can fetch something, in any vendor spelling (`-moz-image-set`,
 * `-webkit-image-set`). Each is removed with its arguments.
 */
const LOADING =
  /(?<![A-Za-z0-9_-])((?:-[a-z]+-)?(?:url|src|image-set|image|cross-fade|element|expression|paint))\s*\(/i;

/**
 * Where the string that opens at `i` ends: the index of its closing quote. -1 when it is not
 * closed, or when a line ends inside it. A browser ends a string at a line break, so a
 * check that read past it would disagree with the browser about where braces are.
 */
function stringEnd(css: string, i: number): number {
  const quote = css[i];
  for (let j = i + 1; j < css.length; j++) {
    const ch = css[j];
    if (ch === quote) return j;
    if (ch === "\n" || ch === "\r" || ch === "\f") return -1;
  }
  return -1;
}

/** The index just past the `)` that closes the `(` at `open`, skipping strings. */
function closeParen(css: string, open: number): number {
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    const ch = css[i];
    if (ch === '"' || ch === "'") {
      const end = stringEnd(css, i);
      if (end < 0) return css.length;
      i = end;
    } else if (ch === "(") depth++;
    else if (ch === ")") {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return css.length;
}

/** True when every `{` has its `}` and every string is closed on its own line. */
function bracesBalance(css: string): boolean {
  let depth = 0;
  for (let i = 0; i < css.length; i++) {
    const ch = css[i];
    if (ch === '"' || ch === "'") {
      const end = stringEnd(css, i);
      if (end < 0) return false;
      i = end;
    } else if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth < 0) return false;
    }
  }
  return depth === 0;
}

/** Applies `step` until the text stops changing, so a removal cannot make a new match. */
function untilStable(text: string, step: (t: string) => string): string {
  let current = text;
  for (let round = 0; round < 50; round++) {
    const next = step(current);
    if (next === current) return current;
    current = next;
  }
  return "";
}

/** The size of a text in bytes, as UTF-8. */
export function byteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

/**
 * The first pass over custom CSS, on its text. Comments, escapes (an escape could spell
 * `url`), and `</style` go, each removal repeated until nothing changes, so removing one
 * cannot make another. Then `@import`, `@charset`, and `@namespace` rules, then every
 * function that can load something. CSS over 20 KB (in bytes), with a `{` or `}` that has
 * no pair, or with a string broken by a line end, is refused, so a theme cannot reach
 * outside its own block. The web app then parses what is left and keeps only colour
 * tokens set at the theme's root (apps/web features/appearance/cssAllow.ts).
 */
export function sanitizeThemeCss(input: string): SanitizedCss {
  const removed = new Set<string>();
  if (byteLength(input) > CUSTOM_CSS_LIMIT) {
    return { css: "", removed: [], error: "Custom CSS can be at most 20 KB." };
  }
  const css0 = untilStable(input, (text) => {
    let t = text.replace(/\/\*[\s\S]*?(\*\/|$)/g, () => {
      return "";
    });
    if (/\\/.test(t)) {
      removed.add("escapes");
      t = t.replace(/\\[0-9a-fA-F]{1,6}\s?|\\[\s\S]?/g, "");
    }
    return t.replace(/<\/?style/gi, () => {
      removed.add("style tags");
      return "";
    });
  });
  let css = css0.replace(/@(import|charset|namespace)\b[^;{}]*(;|$)/gim, (_m, rule: string) => {
    removed.add(`@${rule.toLowerCase()}`);
    return "";
  });
  for (let round = 0; round < 1000; round++) {
    const m = LOADING.exec(css);
    if (!m) break;
    removed.add(`${(m[1] ?? "").toLowerCase()}()`);
    const open = m.index + m[0].length - 1;
    css = css.slice(0, m.index) + css.slice(closeParen(css, open));
  }
  if (LOADING.test(css) || /@import/i.test(css)) {
    return { css: "", removed: [...removed], error: "Custom CSS could not be cleaned." };
  }
  if (!bracesBalance(css)) {
    return {
      css: "",
      removed: [...removed],
      error: "Custom CSS has a { or } without its pair, or a quote that is not closed on its line.",
    };
  }
  return { css: css.trim(), removed: [...removed], error: null };
}

/**
 * The CSS for a theme, nested under its root attribute: `:root[data-theme="custom-id"] { … }`.
 * Its declarations apply to the root while that theme is on. The web app hands this only
 * colour tokens (cssAllow.ts). Empty when there is nothing to add or the CSS is refused.
 */
export function scopedThemeCss(ref: string, css: string): string {
  if (!customIdOf(ref)) return "";
  const clean = sanitizeThemeCss(css);
  if (clean.error || clean.css === "") return "";
  return `:root[data-theme="${ref}"] {\n${clean.css}\n}\n`;
}

/** Up to four preview colours for a token set: window, surface, text, accent. */
export function previewColors(colors: TokenSet): string[] {
  return [colors.bg, colors["surface-2"], colors.text, colors.accent];
}

/** True when `value` is a six-digit hex colour. */
export function isHex(value: string): boolean {
  try {
    parseHex(value);
    return value.startsWith("#");
  } catch {
    return false;
  }
}

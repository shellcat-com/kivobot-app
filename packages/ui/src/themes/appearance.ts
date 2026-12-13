// Appearance: the user's look settings (master plan 6.1, Appearance) and applyAppearance,
// which writes them onto the root element. Values match 8.3 and 8.7.

import { customTokens, findCustomTheme, scopedThemeCss } from "./custom.ts";
import type { Scheme } from "./data.ts";
import { resolveThemeId, themeTokens } from "./derive.ts";

export type ColorScheme = "system" | "light" | "dark";
export type ChatWidth = "compact" | "comfortable" | "wide";

/** Same shape as `Appearance` in master plan 6.1. */
export interface Appearance {
  colorScheme: ColorScheme;
  /** The theme of the light look: a built-in id or `custom-<id>`. */
  lightThemeId: string;
  /** The theme of the dark look. */
  darkThemeId: string;
  /** 0.8 to 1.5, default 1. */
  contrast: number;
  chatWidth: ChatWidth;
  /** "system" or one of INTERFACE_FONTS. */
  interfaceFont: string;
  /** px, 13 to 18. */
  interfaceSize: number;
  promptFont: string;
  promptSize: number;
  /** "system" or one of CODE_FONTS. */
  codeFont: string;
  codeSize: number;
  wordWrap: boolean;
}

/** Dark is the default scheme (master plan 8.3). */
export const DEFAULT_APPEARANCE: Appearance = {
  colorScheme: "dark",
  lightThemeId: "kivo",
  darkThemeId: "kivo",
  contrast: 1,
  chatWidth: "comfortable",
  interfaceFont: "system",
  interfaceSize: 14,
  promptFont: "system",
  promptSize: 14,
  codeFont: "system",
  codeSize: 13,
  wordWrap: true,
};

export const CHAT_WIDTHS: Record<ChatWidth, number> = {
  compact: 640,
  comfortable: 760,
  wide: 920,
};

export const CONTRAST_MIN = 0.8;
export const CONTRAST_MAX = 1.5;
/** The interface size range, in px. */
export const SIZE_MIN = 13;
export const SIZE_MAX = 18;

/** The px range of each size setting. The same as APPEARANCE_LIMITS in the contracts. */
export const SIZE_RANGES = {
  interfaceSize: [SIZE_MIN, SIZE_MAX],
  promptSize: [12, 20],
  codeSize: [12, 20],
} as const satisfies Record<"interfaceSize" | "promptSize" | "codeSize", readonly [number, number]>;

/** Fonts macOS already has (8.7). Nothing is downloaded. */
export const INTERFACE_FONTS = ["system", "SF Pro", "Helvetica Neue", "Avenir Next", "Georgia"];
export const CODE_FONTS = ["system", "SF Mono", "Menlo", "Monaco", "Courier New"];

/** Each system's own UI font (8.11). */
export const SYSTEM_UI_STACK =
  '-apple-system, BlinkMacSystemFont, "Segoe UI Variable Text", "Segoe UI", "Adwaita Sans", Cantarell, system-ui, sans-serif';
export const SYSTEM_CODE_STACK =
  'ui-monospace, "SF Mono", Menlo, "Cascadia Mono", Consolas, "Adwaita Mono", monospace';

const FONT_ALIASES: Record<string, string> = {
  "SF Pro": '"SF Pro Text", "SF Pro"',
};

export function fontStack(font: string, kind: "ui" | "code"): string {
  const fallback = kind === "code" ? SYSTEM_CODE_STACK : SYSTEM_UI_STACK;
  if (!font || font === "system") return fallback;
  const family = FONT_ALIASES[font] ?? `"${font.replace(/"/g, "")}"`;
  return `${family}, ${fallback}`;
}

/** Tokens the contrast setting mixes. Their theme value is written to `--<name>-base`. */
export const CONTRAST_TOKENS = ["border", "text-muted", "text-faint", "border-control"];

/** Keep `n` inside the range. A value that is not a finite number becomes `fallback`. */
function clamp(n: number, lo: number, hi: number, fallback: number): number {
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, n));
}

/** The minimum a root element must offer. `document.documentElement` qualifies. */
export interface AppearanceTarget {
  style: { setProperty(name: string, value: string): void };
  setAttribute(name: string, value: string): void;
}

type SchemeQuery = {
  matches: boolean;
  addEventListener(type: "change", fn: () => void): void;
};

function schemeQuery(): SchemeQuery | null {
  if (typeof globalThis.matchMedia !== "function") return null;
  return globalThis.matchMedia("(prefers-color-scheme: dark)");
}

export function resolveScheme(choice: ColorScheme, prefersDark?: boolean): Scheme {
  if (choice === "light" || choice === "dark") return choice;
  const dark = prefersDark ?? schemeQuery()?.matches ?? true;
  return dark ? "dark" : "light";
}

/** The theme reference a look uses for a scheme. */
export function themeRefFor(appearance: Appearance, scheme: Scheme): string {
  const ref = scheme === "light" ? appearance.lightThemeId : appearance.darkThemeId;
  return typeof ref === "string" ? ref : "kivo";
}

/**
 * The theme a reference names and its tokens. A custom theme the page knows, made for this
 * scheme, is used as it is. Anything else falls back to a built-in theme (kivo when unknown).
 */
export function resolveLook(
  ref: string,
  scheme: Scheme,
): { id: string; tokens: Record<string, string> } {
  const custom = findCustomTheme(ref);
  if (custom && custom.scheme === scheme) return { id: ref, tokens: customTokens(custom) };
  const id = resolveThemeId(ref);
  return { id, tokens: themeTokens(id, scheme) };
}

/** Every property and attribute applyAppearance writes, as plain data. Used by tests. */
export function appearanceProperties(
  appearance: Appearance,
  scheme: Scheme,
): { properties: Record<string, string>; attributes: Record<string, string> } {
  const look = resolveLook(themeRefFor(appearance, scheme), scheme);
  const tokens = look.tokens;
  const properties: Record<string, string> = {};
  for (const [name, value] of Object.entries(tokens)) {
    const key = CONTRAST_TOKENS.includes(name) ? `--${name}-base` : `--${name}`;
    properties[key] = value;
  }
  properties["--contrast"] = String(
    clamp(appearance.contrast, CONTRAST_MIN, CONTRAST_MAX, DEFAULT_APPEARANCE.contrast),
  );
  // An own key only: a stored "toString" must not reach Object.prototype.
  const width = Object.hasOwn(CHAT_WIDTHS, appearance.chatWidth)
    ? CHAT_WIDTHS[appearance.chatWidth]
    : CHAT_WIDTHS.comfortable;
  properties["--chat-width"] = `${width}px`;
  properties["--font-ui"] = fontStack(appearance.interfaceFont, "ui");
  properties["--font-prompt"] = fontStack(appearance.promptFont, "ui");
  properties["--font-code"] = fontStack(appearance.codeFont, "code");
  const size = (key: keyof typeof SIZE_RANGES) =>
    `${clamp(appearance[key], SIZE_RANGES[key][0], SIZE_RANGES[key][1], DEFAULT_APPEARANCE[key])}px`;
  properties["--size-ui"] = size("interfaceSize");
  properties["--size-prompt"] = size("promptSize");
  properties["--size-code"] = size("codeSize");
  properties["--code-white-space"] = appearance.wordWrap ? "pre-wrap" : "pre";
  properties["color-scheme"] = scheme;
  return {
    properties,
    attributes: {
      "data-scheme": scheme,
      "data-color-scheme": appearance.colorScheme,
      "data-theme": look.id,
    },
  };
}

/** The id of the style element that holds a custom theme's CSS. */
export const THEME_CSS_ID = "kivobot-theme-css";

/** Puts the custom CSS of the theme in use on the page, or takes it away. */
function writeThemeCss(ref: string): void {
  const doc = globalThis.document;
  if (!doc?.head) return;
  const custom = findCustomTheme(ref);
  const css = custom ? scopedThemeCss(ref, custom.css) : "";
  let el = doc.getElementById(THEME_CSS_ID);
  if (!css) {
    el?.remove();
    return;
  }
  if (!el) {
    el = doc.createElement("style");
    el.id = THEME_CSS_ID;
    doc.head.appendChild(el);
  }
  if (el.textContent !== css) el.textContent = css;
}

/** The last appearance applied to the document root. The system-scheme listener re-applies it. */
let current: { appearance: Appearance; target: AppearanceTarget } | null = null;
let listening = false;

/**
 * Write the scheme, the theme, the contrast, the chat width, and the fonts and sizes onto the
 * root element. With colorScheme "system" it follows the system while the app runs.
 *
 * A `target` other than the document root is a subtree preview. It gets the scheme and theme
 * attributes and the properties written here, but not every derived token: tokens that
 * tokens.css computes on the root (the contrast mixes, for one) keep the root's values. A
 * subtree target also does not follow the system scheme afterwards; only the root does.
 */
export function applyAppearance(appearance: Appearance, target?: AppearanceTarget): Scheme {
  const root = target ?? (globalThis.document?.documentElement as AppearanceTarget | undefined);
  if (!root) throw new Error("applyAppearance needs a root element");
  const scheme = resolveScheme(appearance.colorScheme);
  const { properties, attributes } = appearanceProperties(appearance, scheme);
  for (const [name, value] of Object.entries(properties)) root.style.setProperty(name, value);
  for (const [name, value] of Object.entries(attributes)) root.setAttribute(name, value);
  const documentRoot = globalThis.document?.documentElement as AppearanceTarget | undefined;
  if (documentRoot && root === documentRoot) {
    current = { appearance, target: root };
    writeThemeCss(attributes["data-theme"] ?? "kivo");
  }

  const query = schemeQuery();
  if (query && !listening) {
    listening = true;
    query.addEventListener("change", () => {
      if (current?.appearance.colorScheme === "system") {
        applyAppearance(current.appearance, current.target);
      }
    });
  }
  return scheme;
}

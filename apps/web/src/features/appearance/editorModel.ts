import type { CustomThemeDraft, CustomThemeSource } from "@kivobot/contracts";
import {
  BASE_TOKENS,
  type BaseToken,
  type ContrastPair,
  deriveTheme,
  failingPairs,
  fixReadability,
  normalizeHex,
  type Scheme,
  sanitizeThemeCss,
  schemeFor,
  THEME_NAME_LIMIT,
  type TokenSet,
} from "@kivobot/ui";

// The editor's state, kept apart from React so it can be tested. A theme is made from two
// colours (`base`); every other token is derived from them unless the user changed it
// (`overrides`, in Advanced, by Fix, or from an import).

export type EditorMode = "create" | "edit" | "add";

export interface EditorDraft {
  /** The theme being edited, or null for a new one. */
  id: string | null;
  mode: EditorMode;
  name: string;
  scheme: Scheme;
  base: { bg: string; accent: string };
  overrides: Partial<TokenSet>;
  css: string;
  /**
   * CSS that came with an imported theme. It is off until the user turns it on in the
   * editor, and it is never applied before the editor has shown it.
   */
  importedCss: string;
  source: CustomThemeSource;
}

/** A window colour to switch to when the look changes and the old one does not fit. */
export const DEFAULT_BG: Record<Scheme, string> = { dark: "#14171c", light: "#f7f5f0" };

export function draftColors(d: EditorDraft): TokenSet {
  return { ...deriveTheme({ ...d.base, scheme: d.scheme }), ...d.overrides, ...d.base };
}

/** A draft from a whole theme: tokens that differ from what the two colours give are kept. */
export function draftFrom(
  theme: { name: string; scheme: Scheme; colors: TokenSet; css: string; source: CustomThemeSource },
  options: { id: string | null; mode: EditorMode },
): EditorDraft {
  const base = { bg: theme.colors.bg, accent: theme.colors.accent };
  const derived = deriveTheme({ ...base, scheme: theme.scheme });
  const overrides: Partial<TokenSet> = {};
  for (const token of BASE_TOKENS) {
    if (token === "bg" || token === "accent") continue;
    if (theme.colors[token] !== derived[token]) overrides[token] = theme.colors[token];
  }
  return {
    id: options.id,
    mode: options.mode,
    name: theme.name.slice(0, THEME_NAME_LIMIT),
    scheme: theme.scheme,
    base,
    overrides,
    // An import's CSS is from a stranger: kept aside, shown, and off until switched on.
    css: options.mode === "add" ? "" : theme.css,
    importedCss: options.mode === "add" ? theme.css : "",
    source: theme.source,
  };
}

/** Turns the imported CSS on (it becomes the theme's CSS) or off. */
export function withImportedCss(d: EditorDraft, on: boolean): EditorDraft {
  return { ...d, css: on ? d.importedCss : "" };
}

export function importedCssOn(d: EditorDraft): boolean {
  return d.importedCss !== "" && d.css === d.importedCss;
}

/** A new theme, starting from the look on screen. */
export function newDraft(scheme: Scheme, current: TokenSet): EditorDraft {
  return {
    id: null,
    mode: "create",
    name: "",
    scheme,
    base: { bg: current.bg, accent: current.accent },
    overrides: {},
    css: "",
    importedCss: "",
    source: { kind: "created" },
  };
}

/** Sets one token. Background and Accent re-derive the tokens nobody changed. */
export function setToken(d: EditorDraft, token: BaseToken, value: string): EditorDraft {
  const hex = normalizeHex(value);
  if (!hex) return d;
  if (token === "bg" || token === "accent") return { ...d, base: { ...d.base, [token]: hex } };
  return { ...d, overrides: { ...d.overrides, [token]: hex } };
}

/** Back to the derived value. */
export function resetToken(d: EditorDraft, token: BaseToken): EditorDraft {
  const { [token]: _gone, ...rest } = d.overrides;
  return { ...d, overrides: rest };
}

/**
 * Light or Dark. A window colour that belongs to the other look is swapped for a fitting
 * one, and changed tokens are dropped: they were picked for the other look.
 */
export function setScheme(d: EditorDraft, scheme: Scheme): EditorDraft {
  if (scheme === d.scheme) return d;
  const bg = schemeFor(d.base.bg) === scheme ? d.base.bg : DEFAULT_BG[scheme];
  return { ...d, scheme, base: { ...d.base, bg }, overrides: {} };
}

export function failing(d: EditorDraft): ContrastPair[] {
  return failingPairs(draftColors(d), d.scheme);
}

/** Fix: nudges only the failing colours. They become changed tokens (or the accent). */
export function fixDraft(d: EditorDraft): EditorDraft {
  const before = draftColors(d);
  const after = fixReadability(before, d.scheme);
  let next = d;
  for (const token of BASE_TOKENS) {
    if (after[token] !== before[token]) next = setToken(next, token, after[token]);
  }
  return next;
}

export type SaveCheck =
  | { ok: true; draft: CustomThemeDraft & { id?: string } }
  | { ok: false; error: "name" | "css"; message?: string };

/** What themes.save gets, or why it cannot be saved yet. */
export function toSave(d: EditorDraft): SaveCheck {
  const name = d.name.trim();
  if (name === "") return { ok: false, error: "name" };
  const css = sanitizeThemeCss(d.css);
  if (css.error) return { ok: false, error: "css", message: css.error };
  return {
    ok: true,
    draft: {
      ...(d.id ? { id: d.id } : {}),
      name: name.slice(0, THEME_NAME_LIMIT),
      scheme: d.scheme,
      colors: draftColors(d),
      css: d.css,
      source: d.source,
    },
  };
}

/** The token whose value is closest to an on-screen colour, when it is close enough. */
export function nearestToken(colors: TokenSet, rgb: [number, number, number]): BaseToken | null {
  let best: BaseToken | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const token of BASE_TOKENS) {
    const hex = colors[token].slice(1);
    const r = Number.parseInt(hex.slice(0, 2), 16);
    const g = Number.parseInt(hex.slice(2, 4), 16);
    const b = Number.parseInt(hex.slice(4, 6), 16);
    const distance = Math.hypot(r - rgb[0], g - rgb[1], b - rgb[2]);
    if (distance < bestDistance) {
      bestDistance = distance;
      best = token;
    }
  }
  return bestDistance <= 12 ? best : null;
}

/** `rgb(1, 2, 3)`, `rgba(1, 2, 3, 0.5)`, or `color(srgb 0.1 0.2 0.3)`, or null when clear. */
export function parseCssColor(value: string): [number, number, number] | null {
  const v = value.trim();
  let m = /^rgba?\(\s*([\d.]+)[ ,]+([\d.]+)[ ,]+([\d.]+)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(v);
  if (m) {
    const alpha = m[4] === undefined ? 1 : Number.parseFloat(m[4]) / (m[4].endsWith("%") ? 100 : 1);
    if (alpha < 0.5) return null;
    return [Number(m[1]), Number(m[2]), Number(m[3])];
  }
  m = /^color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)$/.exec(v);
  if (m) {
    if (m[4] !== undefined && Number.parseFloat(m[4]) < 0.5) return null;
    return [Number(m[1]) * 255, Number(m[2]) * 255, Number(m[3]) * 255];
  }
  return null;
}

import {
  AVATAR_COLORS,
  BASE_TOKENS,
  BOT_BODIES,
  BOT_INK,
  type ContrastPair,
  contrast,
  customTokens,
  failingPairs,
  mix,
  type Scheme,
  sanitizeThemeCss,
  type TokenSet,
} from "@kivobot/ui";
import { formatColor, over, parseColor, type Rgba, toHex6 } from "./cssColor";

// The second pass over a theme's custom CSS (T27 review). The first pass, sanitizeThemeCss
// in @kivobot/ui, works on the text. This one lets the browser parse it
// (`new CSSStyleSheet()` + `replaceSync`) and keeps one thing only: a colour token, set at
// the theme's root, to one plain colour.
//
// - Every rule with a selector is dropped, and every at-rule. A theme cannot reach one part
//   of the page, such as the command on an approval card.
// - Every property that is not on the list of colour tokens is dropped: sizes, spaces,
//   radii, fonts, durations, Tailwind's `--tw-*`, and every plain property.
// - Every value that is not one colour is dropped: var(), url(), `transparent`.
// - Text must stay readable. A colour that takes text below 3 to 1 against what it sits on
//   is dropped.
//
// What is kept is written out again from the parsed colour, so no text from the theme
// reaches the page. Anything dropped is listed for the editor to show.

/** The colour tokens of tokens.css whose value is one colour. Names without the `--`. */
const DERIVED_TOKENS = [
  "ink-on-fill",
  "border-control",
  "shadow-color",
  "sheet-rail",
  "sheet-ground",
  "card",
  "field",
  "scrim",
  "accent-hover",
  "accent-press",
  "danger-hover",
  "danger-press",
  "surface-3-hover",
  "surface-3-press",
  "hover-wash",
  "diff-add",
  "diff-remove",
];

/** Code colours per scheme, the same as tokens.css (cssAllow.test.ts checks). */
export const CODE_COLORS: Record<Scheme, Record<string, string>> = {
  dark: {
    "code-keyword": "#c9a8ff",
    "code-string": "#b5d98b",
    "code-function": "#8fcbff",
    "code-constant": "#f2c46f",
    "code-parameter": "#ffae94",
  },
  light: {
    "code-keyword": "#6436b8",
    "code-string": "#3b630f",
    "code-function": "#1b5894",
    "code-constant": "#774c00",
    "code-parameter": "#9c3a18",
  },
};

const BOT_PARTS = ["", "-ink", "-hi", "-lo", "-soft"];

/** Every token custom CSS may set. Names without the `--`. */
export const COLOR_TOKENS: ReadonlySet<string> = new Set([
  ...BASE_TOKENS,
  ...DERIVED_TOKENS,
  ...Object.keys(CODE_COLORS.dark),
  ...AVATAR_COLORS.flatMap((color) => BOT_PARTS.map((part) => `bot-${color}${part}`)),
]);

/** Tokens that sit over other things, so they may be see-through. All others must be solid. */
const SEE_THROUGH = new Set(["scrim", "hover-wash", "diff-add", "diff-remove", "shadow-color"]);

/** The lowest contrast text may have against what it sits on. */
const FLOOR = 3;

export function allowedProperty(name: string): boolean {
  return name.startsWith("--") && COLOR_TOKENS.has(name.slice(2));
}

// ---- the parts of the CSSOM this walks ----

export interface DeclarationsLike {
  length: number;
  item(index: number): string;
  getPropertyValue(name: string): string;
  getPropertyPriority(name: string): string;
}

export interface RuleLike {
  constructor: { name: string };
  selectorText?: string;
  conditionText?: string;
  style?: DeclarationsLike;
  cssRules?: ArrayLike<RuleLike>;
  cssText?: string;
}

/** Parses CSS into rules, or returns null when the page cannot. */
export type CssParser = (css: string) => ArrayLike<RuleLike> | null;

export const browserParser: CssParser = (css) => {
  const Sheet = (globalThis as { CSSStyleSheet?: new () => CSSStyleSheet }).CSSStyleSheet;
  if (typeof Sheet !== "function") return null;
  try {
    const sheet = new Sheet();
    sheet.replaceSync(css);
    return sheet.cssRules as unknown as ArrayLike<RuleLike>;
  } catch {
    return null;
  }
};

/** The wrapper the CSS is parsed in, so its plain declarations are the root's. */
const SCOPE = ":root";

function short(text: string): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length > 60 ? `${one.slice(0, 59)}…` : one;
}

/** A short name for a rule that is dropped whole. */
function ruleLabel(rule: RuleLike): string {
  const kind = rule.constructor.name;
  if (kind === "CSSStyleRule") return short(`${rule.selectorText ?? ""} { … }`);
  if (kind === "CSSMediaRule") return short(`@media ${rule.conditionText ?? ""} { … }`);
  if (kind === "CSSSupportsRule") return short(`@supports ${rule.conditionText ?? ""} { … }`);
  return short(rule.cssText ?? kind);
}

/** Keeps the colour tokens of one declaration block in `kept`. The rest goes to `dropped`. */
function declarations(style: DeclarationsLike, kept: Map<string, Rgba>, dropped: string[]): void {
  for (let i = 0; i < style.length; i++) {
    const name = style.item(i);
    const value = style.getPropertyValue(name).trim();
    if (!allowedProperty(name)) {
      dropped.push(`${name}: ${short(value)}`);
      continue;
    }
    const token = name.slice(2);
    const color = parseColor(value);
    if (!color) {
      dropped.push(`${name}: ${short(value)} (not one plain colour)`);
      continue;
    }
    if (color.a < 1 && !SEE_THROUGH.has(token)) {
      dropped.push(`${name}: ${short(value)} (must be a solid colour)`);
      continue;
    }
    kept.set(token, color);
  }
}

/** The declarations that sit directly in the root block. Every rule is dropped. */
function rootTokens(rules: ArrayLike<RuleLike>, dropped: string[]): Map<string, Rgba> {
  const kept = new Map<string, Rgba>();
  for (let i = 0; i < rules.length; i++) {
    const rule = rules[i] as RuleLike;
    if (rule.constructor.name !== "CSSStyleRule" || rule.selectorText !== SCOPE || !rule.style) {
      dropped.push(ruleLabel(rule));
      continue;
    }
    declarations(rule.style, kept, dropped);
    const inner = rule.cssRules ?? [];
    for (let j = 0; j < inner.length; j++) {
      const nested = inner[j] as RuleLike;
      // Declarations written after a nested rule. They are still the root's own.
      if (nested.constructor.name === "CSSNestedDeclarations" && nested.style) {
        declarations(nested.style, kept, dropped);
      } else {
        dropped.push(ruleLabel(nested));
      }
    }
  }
  return kept;
}

// ---- readable text ----

/** The theme the CSS belongs to. Its colours decide what stays readable. */
export interface ThemeColors {
  colors: TokenSet;
  scheme: Scheme;
}

function rgbaOf(hex: string, a = 1): Rgba {
  const c = parseColor(hex);
  if (!c) throw new Error(`Not a colour: ${hex}`);
  return { ...c, a };
}

/**
 * For each pair of text and what it sits on that is below 3 to 1, the tokens in `set` that
 * the pair's two colours come from. Each value is worked out the way tokens.css does it,
 * with the tokens in `set` in place. A pair that no token in `set` touches is the theme's
 * own and is not listed.
 */
function hardToRead(theme: ThemeColors, set: Map<string, Rgba>): Array<Set<string>> {
  const dark = theme.scheme === "dark";
  const written: Record<string, string> = {
    ...customTokens(theme),
    ...CODE_COLORS[theme.scheme],
  };
  for (const color of AVATAR_COLORS) {
    written[`bot-${color}`] = BOT_BODIES[theme.scheme][color];
    written[`bot-${color}-ink`] = BOT_INK[theme.scheme];
  }
  let touched = new Set<string>();
  const solid = (name: string): string => {
    const own = set.get(name);
    if (own && own.a >= 1) {
      touched.add(name);
      return toHex6(own);
    }
    const value = written[name];
    if (value !== undefined) return value;
    switch (name) {
      case "card":
        return solid(dark ? "surface-2" : "surface-1");
      case "field":
        return solid(dark ? "surface-3" : "surface-1");
      case "sheet-ground":
        return solid(dark ? "surface-1" : "bg");
      case "sheet-rail":
        return dark ? solid("bg") : mix(solid("surface-3"), solid("bg"), 0.4);
      case "accent-hover":
        return mix(solid("accent"), solid("text"), 0.86);
      case "accent-press":
        return mix(solid("accent"), solid("text"), 0.76);
      case "danger-hover":
        return mix(solid("danger"), solid("text"), 0.86);
      case "danger-press":
        return mix(solid("danger"), solid("text"), 0.76);
      case "surface-3-hover":
        return mix(solid("surface-3"), solid("text"), 0.88);
      case "surface-3-press":
        return mix(solid("surface-3"), solid("text"), 0.8);
    }
    const soft = /^bot-([a-z]+)-soft$/.exec(name);
    if (soft) return mix(solid(`bot-${soft[1]}`), solid("surface-2"), 0.16);
    throw new Error(`Unknown token ${name}`);
  };
  const wash = (name: string): Rgba => {
    const own = set.get(name);
    if (own) {
      touched.add(name);
      return own;
    }
    if (name === "hover-wash") return rgbaOf(solid("surface-3"), 0.6);
    return rgbaOf(solid(name === "diff-add" ? "success" : "danger"), 0.16);
  };

  const bad: Array<Set<string>> = [];
  const check = (ink: () => string, ground: () => string) => {
    touched = new Set();
    const ratio = contrast(ink(), ground());
    if (ratio < FLOOR && touched.size > 0) bad.push(touched);
  };

  const surfaces = [
    "bg",
    "surface-1",
    "surface-2",
    "surface-3",
    "card",
    "field",
    "sheet-rail",
    "sheet-ground",
  ];
  const grounds = [...surfaces, ...AVATAR_COLORS.map((color) => `bot-${color}-soft`)];
  const inks = ["text", "text-muted", "text-faint", ...Object.keys(CODE_COLORS.dark)];
  // A hovered or pressed button carries its label in --text. Quieter text does not sit there.
  for (const ground of ["surface-3-hover", "surface-3-press"]) {
    check(
      () => solid("text"),
      () => solid(ground),
    );
  }
  for (const ink of inks) {
    for (const ground of grounds) {
      check(
        () => solid(ink),
        () => solid(ground),
      );
    }
    for (const tint of ["hover-wash", "diff-add", "diff-remove"]) {
      for (const under of surfaces) {
        check(
          () => solid(ink),
          () => toHex6(over(wash(tint), rgbaOf(solid(under)))),
        );
      }
    }
  }
  const fills = [
    "accent",
    "success",
    "warning",
    "danger",
    "accent-hover",
    "accent-press",
    "danger-hover",
    "danger-press",
  ];
  for (const fill of fills) {
    check(
      () => solid("ink-on-fill"),
      () => solid(fill),
    );
  }
  for (const color of AVATAR_COLORS) {
    check(
      () => solid(`bot-${color}-ink`),
      () => solid(`bot-${color}`),
    );
  }
  return bad;
}

/**
 * Takes out of `kept` every token that makes text hard to read, and lists it. A pair that
 * one token alone breaks names its culprit, so those go first and the check runs again:
 * `--text` the colour of the window must not take `--success` with it because both colour
 * an added line. Only when every failing pair has more than one token do all of them go.
 */
function keepReadable(theme: ThemeColors, kept: Map<string, Rgba>, dropped: string[]): void {
  try {
    for (let round = 0; round <= COLOR_TOKENS.size && kept.size > 0; round++) {
      const failing = hardToRead(theme, kept);
      if (failing.length === 0) return;
      const alone = failing.filter((tokens) => tokens.size === 1);
      const bad = new Set((alone.length > 0 ? alone : failing).flatMap((tokens) => [...tokens]));
      for (const name of bad) {
        const color = kept.get(name);
        if (color) dropped.push(`--${name}: ${formatColor(color)} (text would be hard to read)`);
        kept.delete(name);
      }
    }
  } catch {
    // The theme's own colours cannot be read, so nothing can be checked: nothing is kept.
    for (const [name, color] of kept) dropped.push(`--${name}: ${formatColor(color)}`);
    kept.clear();
  }
}

export interface CleanCss {
  /** What may be applied, to be scoped under the theme's root attribute. */
  css: string;
  /** The tokens `css` sets, by name without the `--`. */
  tokens: Record<string, string>;
  /** Each part that was taken out, in a short form for the editor. */
  dropped: string[];
  /** Set when the CSS cannot be used at all. */
  error: string | null;
}

/**
 * Both passes. The text pass first (size in bytes, comments, escapes, quotes, loading
 * functions), then the browser parse, the list of colour tokens, and the readable-text
 * check against the theme's colours. Where the page cannot parse CSS, nothing is applied.
 *
 * Each token is written `!important`, because applyAppearance writes a theme's colours
 * inline on the root element, and only an important rule wins over an inline one.
 */
export function cleanThemeCss(
  input: string,
  theme: ThemeColors,
  parse: CssParser = browserParser,
): CleanCss {
  if (input.trim() === "") return { css: "", tokens: {}, dropped: [], error: null };
  const text = sanitizeThemeCss(input);
  if (text.error) return { css: "", tokens: {}, dropped: text.removed, error: text.error };
  if (text.css === "") return { css: "", tokens: {}, dropped: text.removed, error: null };
  const rules = parse(`${SCOPE} {\n${text.css}\n}`);
  if (!rules) return { css: "", tokens: {}, dropped: [...text.removed], error: null };
  const dropped: string[] = [...text.removed];
  const kept = rootTokens(rules, dropped);
  keepReadable(theme, kept, dropped);
  const tokens: Record<string, string> = {};
  for (const [name, color] of kept) tokens[name] = formatColor(color);
  const css = Object.entries(tokens)
    .map(([name, value]) => `--${name}: ${value} !important;`)
    .join("\n");
  return { css, tokens, dropped, error: null };
}

/**
 * The contrast pairs that fail once the CSS's tokens are in place: the same check the
 * editor runs on a theme's colours, on the colours the page will show.
 */
export function failingWithCss(theme: ThemeColors, tokens: Record<string, string>): ContrastPair[] {
  const colors = { ...theme.colors };
  for (const token of BASE_TOKENS) {
    const value = tokens[token];
    if (value !== undefined && /^#[0-9a-f]{6}$/.test(value)) colors[token] = value;
  }
  try {
    return failingPairs(colors, theme.scheme);
  } catch {
    return [];
  }
}

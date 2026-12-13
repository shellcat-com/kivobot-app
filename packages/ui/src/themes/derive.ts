// Tokens derived from a theme's base set, and the contrast pairs every theme must pass.

import { AVATAR_COLORS } from "../avatar/types.ts";
import { contrast, mix } from "./color.ts";
import { BOT_BODIES, BOT_INK, type Scheme, THEMES, type ThemeId, type TokenSet } from "./data.ts";

/** How much of a bot's body colour goes into its message tint. Same as tokens.css. */
export const BOT_SOFT_AMOUNT = 0.16;

/** Text on filled accent and state colours (primary and danger buttons, badges). */
export function inkOnFill(scheme: Scheme, set: TokenSet): string {
  return scheme === "dark" ? set.bg : set["surface-1"];
}

/**
 * The border that marks a control (inputs, switches, sliders). It must reach 3 to 1 against
 * the surfaces a control sits on, so it is the faint text colour pulled toward `--border`
 * only as far as that allows.
 */
export function controlBorder(set: TokenSet): string {
  const behind = [set.bg, set["surface-1"], set["surface-2"], set["surface-3"]];
  let best = set["text-faint"];
  for (let step = 0; step <= 100; step += 2) {
    const candidate = mix(set["text-faint"], set.border, 1 - step / 100);
    if (behind.every((s) => contrast(candidate, s) >= 3.05)) best = candidate;
    else break;
  }
  return best;
}

/** A theme id that is not known (old or damaged settings) falls back to the kivo theme. */
export function resolveThemeId(themeId: string): ThemeId {
  return Object.hasOwn(THEMES, themeId) ? (themeId as ThemeId) : "kivo";
}

/** Every token value a set of base tokens writes onto the root element, at contrast 1. */
export function setTokens(set: TokenSet, scheme: Scheme): Record<string, string> {
  return {
    ...set,
    "ink-on-fill": inkOnFill(scheme, set),
    "border-control": controlBorder(set),
  };
}

/** Every token value a theme writes onto the root element for one scheme, at contrast 1. */
export function themeTokens(themeId: ThemeId, scheme: Scheme): Record<string, string> {
  return setTokens(THEMES[resolveThemeId(themeId)][scheme], scheme);
}

export function botSoft(themeId: ThemeId, scheme: Scheme, body: string): string {
  return mix(body, THEMES[resolveThemeId(themeId)][scheme]["surface-2"], BOT_SOFT_AMOUNT);
}

export interface ContrastPair {
  fg: string;
  bg: string;
  fgValue: string;
  bgValue: string;
  ratio: number;
  min: number;
  kind: "text" | "non-text";
}

/** The pairs section 10 requires, for one theme and scheme. */
export function contrastPairs(themeId: ThemeId, scheme: Scheme): ContrastPair[] {
  return contrastPairsForSet(THEMES[resolveThemeId(themeId)][scheme], scheme);
}

/** The same pairs for any set of base tokens, such as a custom theme (T27). */
export function contrastPairsForSet(set: TokenSet, scheme: Scheme): ContrastPair[] {
  const t = setTokens(set, scheme);
  const v = (name: string): string => {
    const value = t[name];
    if (!value) throw new Error(`Unknown token ${name}`);
    return value;
  };
  const pairs: ContrastPair[] = [];
  const add = (fg: string, bg: string, min: number, fgValue = v(fg), bgValue = v(bg)) => {
    pairs.push({
      fg,
      bg,
      fgValue,
      bgValue,
      ratio: contrast(fgValue, bgValue),
      min,
      kind: min >= 4.5 ? "text" : "non-text",
    });
  };

  const surfaces = ["bg", "surface-1", "surface-2", "surface-3"];
  for (const fg of ["text", "text-muted", "text-faint"]) {
    for (const bg of surfaces) add(fg, bg, 4.5);
  }
  for (const fg of ["success", "warning", "danger"]) {
    for (const bg of surfaces) add(fg, bg, 4.5);
  }
  for (const bg of ["accent", "success", "warning", "danger"]) add("ink-on-fill", bg, 4.5);
  for (const bg of ["bg", "surface-1", "surface-2"]) add("accent", bg, 3);
  for (const bg of surfaces) add("border-control", bg, 3);

  const bodies = BOT_BODIES[scheme];
  for (const color of AVATAR_COLORS) {
    const body = bodies[color];
    const soft = mix(body, set["surface-2"], BOT_SOFT_AMOUNT);
    add("text", `bot-${color}-soft`, 4.5, v("text"), soft);
    add("text-muted", `bot-${color}-soft`, 4.5, v("text-muted"), soft);
    add(`bot-${color}-ink`, `bot-${color}`, 4.5, BOT_INK[scheme], body);
  }
  return pairs;
}

// Renders the scheme blocks of tokens.css from the theme data, so the CSS defaults and the
// theme data can never drift apart. `bun run --filter @kivobot/ui tokens` rewrites the block,
// and a test fails if tokens.css is out of date.

import { AVATAR_COLORS } from "../avatar/types.ts";
import { CONTRAST_TOKENS } from "./appearance.ts";
import { BOT_BODIES, BOT_INK, type Scheme } from "./data.ts";
import { themeTokens } from "./derive.ts";

export const GENERATED_START = "/* @generated scheme tokens: start */";
export const GENERATED_END = "/* @generated scheme tokens: end */";

/** Shadow colour per scheme. Shadows exist only on things that float. */
export const SHADOW_COLOR: Record<Scheme, string> = {
  dark: "rgb(0 0 0 / 0.42)",
  light: "rgb(20 28 38 / 0.14)",
};

function schemeLines(scheme: Scheme): string[] {
  const lines = [`color-scheme: ${scheme};`];
  for (const [name, value] of Object.entries(themeTokens("kivo", scheme))) {
    const key = CONTRAST_TOKENS.includes(name) ? `--${name}-base` : `--${name}`;
    lines.push(`${key}: ${value};`);
  }
  lines.push(`--shadow-color: ${SHADOW_COLOR[scheme]};`);
  for (const color of AVATAR_COLORS) {
    lines.push(`--bot-${color}: ${BOT_BODIES[scheme][color]};`);
    lines.push(`--bot-${color}-ink: ${BOT_INK[scheme]};`);
    // The two facet tones. Dark bodies are bright, so the second tone is a shade.
    // Light bodies are deep, so the second tone is a lighter fold.
    if (scheme === "dark") {
      lines.push(`--bot-${color}-hi: var(--bot-${color});`);
      lines.push(`--bot-${color}-lo: color-mix(in oklab, var(--bot-${color}) 66%, #000);`);
    } else {
      lines.push(`--bot-${color}-hi: color-mix(in oklab, var(--bot-${color}) 62%, #fff);`);
      lines.push(`--bot-${color}-lo: var(--bot-${color});`);
    }
  }
  return lines;
}

function block(selector: string, lines: string[], indent = ""): string {
  return `${indent}${selector} {\n${lines.map((l) => `${indent}  ${l}`).join("\n")}\n${indent}}`;
}

export function renderSchemeCss(): string {
  return [
    GENERATED_START,
    "/* Default theme Kivo. applyAppearance writes other themes inline on the root element. */",
    block(':root,\n:root[data-scheme="dark"]', schemeLines("dark")),
    "",
    block(':root[data-scheme="light"]', schemeLines("light")),
    GENERATED_END,
  ].join("\n");
}

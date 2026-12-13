import { APPEARANCE_LIMITS } from "@kivobot/contracts";
import { CODE_FONTS, fontStack, INTERFACE_FONTS, SIZE_RANGES } from "@kivobot/ui";
import { t } from "../../copy/en";

// The font choices of master plan 8.7: fonts macOS already has, nothing downloaded. Each
// choice is written as a stack that ends in the system font (fontStack in @kivobot/ui), so a
// font that is not installed falls back without an error.

export type FontKind = "interface" | "prompt" | "code";

export function fontChoices(kind: FontKind): readonly string[] {
  return kind === "code" ? CODE_FONTS : INTERFACE_FONTS;
}

/** The CSS stack a choice becomes, the same one applyAppearance writes. */
export function stackFor(kind: FontKind, font: string): string {
  return fontStack(font, kind === "code" ? "code" : "ui");
}

/** The sizes offered: what both the settings schema and applyAppearance accept. */
export function sizeRange(kind: FontKind): { min: number; max: number } {
  const limits = APPEARANCE_LIMITS[`${kind}Size`];
  const [uiMin, uiMax] = SIZE_RANGES[`${kind}Size`];
  return { min: Math.max(limits.min, uiMin), max: Math.min(limits.max, uiMax) };
}

export function fontOptions(kind: FontKind, current: string) {
  const choices = fontChoices(kind);
  // A font saved by hand or by an older version still shows as itself.
  const all = choices.includes(current) ? choices : [...choices, current];
  return all.map((font) => ({
    value: font,
    label: font === "system" ? t("appearance.type.system") : font,
  }));
}

export function sizeOptions(kind: FontKind, current: number) {
  const { min, max } = sizeRange(kind);
  const sizes: number[] = [];
  for (let n = min; n <= max; n += 1) sizes.push(n);
  if (!sizes.includes(current)) sizes.push(current);
  sizes.sort((a, b) => a - b);
  return sizes.map((n) => ({ value: String(n), label: t("appearance.type.px", { size: n }) }));
}

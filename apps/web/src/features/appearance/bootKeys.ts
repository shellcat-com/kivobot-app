import { appearanceProperties, DEFAULT_APPEARANCE } from "@kivobot/ui";

// The theme properties the before-first-paint block writes, in a fixed order. Shared by
// boot.ts (built-in themes) and themes.ts (the cache of custom themes).

/** Properties applyAppearance writes that do not come from the theme. */
export const NOT_THEME = new Set([
  "--contrast",
  "--chat-width",
  "--font-ui",
  "--font-prompt",
  "--font-code",
  "--size-ui",
  "--size-prompt",
  "--size-code",
  "--code-white-space",
  "color-scheme",
]);

export const BOOT_THEME_KEYS: readonly string[] = Object.keys(
  appearanceProperties(DEFAULT_APPEARANCE, "dark").properties,
).filter((k) => !NOT_THEME.has(k));

/**
 * Where themes.ts keeps custom themes for the next load. The boot block reads it. The name
 * changes when the rules for custom CSS get stricter, so CSS cached under the old rules is
 * never painted.
 */
export const CUSTOM_CACHE_KEY = "kivobot.appearance.custom.v2";
/** Earlier names of the cache. themes.ts removes them. */
export const OLD_CUSTOM_CACHE_KEYS = ["kivobot.appearance.custom"];

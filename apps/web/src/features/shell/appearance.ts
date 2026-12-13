import type { Appearance } from "@kivobot/contracts";
import {
  applyAppearance,
  CHAT_WIDTHS,
  CONTRAST_MAX,
  CONTRAST_MIN,
  DEFAULT_APPEARANCE,
  SIZE_RANGES,
} from "@kivobot/ui";

// The look before first paint (master plan 8.7): the last appearance is kept in local
// storage and applied before React renders, so the page never flashes the wrong theme.
// The appearance task (T16) reads and writes the same key.

export const APPEARANCE_CACHE_KEY = "kivobot.appearance";

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

const SCHEMES = ["system", "light", "dark"];

/** The range each number may be in, the same as in applyAppearance. */
const RANGES: Record<string, readonly [number, number]> = {
  contrast: [CONTRAST_MIN, CONTRAST_MAX],
  ...SIZE_RANGES,
};

/**
 * The fields of a stored value that are safe to apply. A field of the wrong type, a number
 * outside its range, and a field we do not know are dropped, so a damaged cache can never
 * make applyAppearance throw. An unknown theme name is kept: applyAppearance falls back.
 */
export function cleanAppearance(value: unknown): Partial<Appearance> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
  const out: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(value)) {
    if (!Object.hasOwn(DEFAULT_APPEARANCE, key)) continue;
    const range = RANGES[key];
    let ok: boolean;
    if (range) {
      ok = typeof field === "number" && field >= range[0] && field <= range[1];
    } else if (key === "wordWrap") {
      ok = typeof field === "boolean";
    } else if (key === "colorScheme") {
      ok = typeof field === "string" && SCHEMES.includes(field);
    } else if (key === "chatWidth") {
      ok = typeof field === "string" && Object.hasOwn(CHAT_WIDTHS, field);
    } else {
      ok = typeof field === "string";
    }
    if (ok) out[key] = field;
  }
  return out as Partial<Appearance>;
}

/**
 * A cache written before T27 has one `themeId`. Both looks take it, as the settings loader
 * does, so the first paint after an upgrade is the user's theme and not Kivo.
 */
export function upgradeCache(value: object): object {
  const v = value as Record<string, unknown>;
  if (typeof v.themeId !== "string" || "lightThemeId" in v || "darkThemeId" in v) return value;
  return { ...v, lightThemeId: v.themeId, darkThemeId: v.themeId };
}

/** The cached appearance, or null when there is none or it cannot be read. */
export function readCachedAppearance(): Appearance | null {
  const raw = storage()?.getItem(APPEARANCE_CACHE_KEY);
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null) return null;
    return { ...DEFAULT_APPEARANCE, ...cleanAppearance(upgradeCache(value)) } as Appearance;
  } catch {
    return null;
  }
}

export function cacheAppearance(appearance: Appearance): void {
  try {
    storage()?.setItem(APPEARANCE_CACHE_KEY, JSON.stringify(appearance));
  } catch {
    // Private mode or a full disk: the next load uses the defaults until settings arrive.
  }
}

/** Applies the default look. Never throws: with no page to paint it does nothing. */
export function applyDefaultAppearance(): void {
  try {
    applyAppearance(DEFAULT_APPEARANCE as Appearance);
  } catch {
    // Nothing to paint on. The stylesheet's own defaults stay.
  }
}

/**
 * Applies the cached look, or the defaults. Call before the first render. A cache that
 * cannot be applied gives the defaults, never a blank page.
 */
export function applyCachedAppearance(): void {
  try {
    applyAppearance(readCachedAppearance() ?? (DEFAULT_APPEARANCE as Appearance));
  } catch {
    applyDefaultAppearance();
  }
}

/** Applies a look and keeps the cache in step. */
export function applyAndCache(appearance: Appearance): void {
  applyAppearance(appearance);
  cacheAppearance(appearance);
}

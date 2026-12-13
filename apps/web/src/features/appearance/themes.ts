import type { Appearance, CustomTheme } from "@kivobot/contracts";
import {
  appearanceProperties,
  applyAppearance,
  type CustomThemeLike,
  customRef,
  DEFAULT_APPEARANCE,
  putCustomTheme,
  removeCustomTheme,
  type Scheme,
  scopedThemeCss,
  setCustomThemes,
} from "@kivobot/ui";
import { call } from "../../client/rpc";
import { useAppStore } from "../../hooks";
import { applyAndCache } from "../shell/appearance";
import { BOOT_THEME_KEYS, CUSTOM_CACHE_KEY, OLD_CUSTOM_CACHE_KEYS } from "./bootKeys";
import { cleanThemeCss } from "./cssAllow";
import { saver } from "./live";

// Custom themes on the page (T27). The list comes from themes.list and theme.changed events
// (state/apply.ts). Each change goes into @kivobot/ui's list, so applyAppearance can paint a
// custom theme, and into local storage, so the before-first-paint block can paint it on
// the next load without a flash. The editor's live preview is one more theme in that list.

export { CUSTOM_CACHE_KEY };
/** The id the editor previews under. Never saved. */
export const PREVIEW_ID = "__preview";

/**
 * The cache: `{ themes, painted }`. `themes` seeds the list before the daemon answers.
 * `painted` is what the boot block writes for each one, keyed by `custom-<id>`.
 */
/** What the boot block reads for one custom theme. */
export interface CachedCustomTheme {
  scheme: Scheme;
  /** Values in the order of BOOT_THEME_KEYS. */
  values: string[];
  /** The theme's CSS, already scoped. Empty when it has none. */
  css: string;
}

function storage(): Pick<Storage, "getItem" | "setItem" | "removeItem"> | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The token values a custom theme paints, in BOOT_THEME_KEYS order. */
export function cachedEntry(theme: CustomThemeLike): CachedCustomTheme {
  const ref = customRef(theme.id);
  const { properties } = appearanceProperties(
    { ...DEFAULT_APPEARANCE, lightThemeId: ref, darkThemeId: ref },
    theme.scheme,
  );
  return {
    scheme: theme.scheme,
    values: BOOT_THEME_KEYS.map((k) => properties[k] ?? ""),
    css: scopedThemeCss(ref, theme.css),
  };
}

let preview: CustomThemeLike | null = null;

/**
 * A theme as the page may apply it: only its fields, and its CSS through both passes
 * (cssAllow.ts). Nothing a theme brings reaches the page any other way.
 */
export function safeTheme(theme: CustomThemeLike): CustomThemeLike {
  const { id, name, scheme, colors } = theme;
  return { id, name, scheme, colors, css: cleanThemeCss(theme.css, { colors, scheme }).css };
}

/** Hands the list to @kivobot/ui and to the cache. */
export function syncCustomThemes(themes: CustomThemeLike[]): void {
  const kept = themes.map(safeTheme);
  setCustomThemes(kept);
  if (preview) putCustomTheme(preview);
  const painted: Record<string, CachedCustomTheme> = {};
  for (const theme of kept) painted[customRef(theme.id)] = cachedEntry(theme);
  try {
    const store = storage();
    if (themes.length === 0) store?.removeItem(CUSTOM_CACHE_KEY);
    else store?.setItem(CUSTOM_CACHE_KEY, JSON.stringify({ themes: kept, painted }));
  } catch {
    // Private mode or a full disk: the next load paints Kivo until the list arrives.
  }
}

/** The themes the last page cached, so the first paint and the first apply can use them. */
export function readCachedThemes(): CustomThemeLike[] {
  try {
    const raw = storage()?.getItem(CUSTOM_CACHE_KEY);
    if (!raw) return [];
    const value = JSON.parse(raw) as { themes?: unknown };
    if (!Array.isArray(value.themes)) return [];
    return value.themes.filter(
      (t): t is CustomThemeLike =>
        typeof t === "object" &&
        t !== null &&
        typeof (t as CustomThemeLike).id === "string" &&
        ((t as CustomThemeLike).scheme === "light" || (t as CustomThemeLike).scheme === "dark") &&
        typeof (t as CustomThemeLike).colors === "object" &&
        typeof (t as CustomThemeLike).css === "string",
    );
  } catch {
    return [];
  }
}

/** The look on screen, from the saver, repainted with the current list. */
function repaint(): void {
  if (preview || !globalThis.document?.documentElement) return;
  try {
    applyAndCache(saver.appearance());
  } catch {
    // Nothing to paint on. The next settings change paints.
  }
}

export async function loadCustomThemes(): Promise<void> {
  const { themes } = await call("themes.list", {});
  useAppStore.setState({ customThemes: Object.fromEntries(themes.map((t) => [t.id, t])) });
}

let started = false;

/** Seeds the list from the cache, then follows the daemon. Called once from register.ts. */
export function startCustomThemes(): void {
  if (started) return;
  started = true;
  try {
    for (const key of OLD_CUSTOM_CACHE_KEYS) storage()?.removeItem(key);
  } catch {
    // Nothing reads the old cache, so leaving it is safe.
  }
  setCustomThemes(readCachedThemes().map(safeTheme));
  useAppStore.subscribe((state, prev) => {
    if (state.customThemes !== prev.customThemes) {
      syncCustomThemes(Object.values(state.customThemes));
      repaint();
    }
    if (state.connection === "open" && prev.connection !== "open") {
      loadCustomThemes().catch(() => {
        // The grid shows the built-in themes. The list loads on the next reconnect.
      });
    }
  });
}

// ---- the editor's live preview ----

/** The look a preview paints: the draft, in its own scheme. */
export function previewAppearance(base: Appearance, scheme: Scheme): Appearance {
  const ref = customRef(PREVIEW_ID);
  return {
    ...base,
    colorScheme: scheme,
    ...(scheme === "light" ? { lightThemeId: ref } : { darkThemeId: ref }),
  };
}

/** Paints the whole app with a draft. Nothing is saved. */
export function showPreview(theme: Omit<CustomThemeLike, "id">): void {
  preview = safeTheme({ ...theme, id: PREVIEW_ID });
  putCustomTheme(preview);
  applyAppearance(previewAppearance(saver.appearance(), theme.scheme));
}

/** Puts the saved look back. `repaint: false` when the caller paints next. */
export function endPreview(options: { repaint?: boolean } = {}): void {
  if (!preview) return;
  preview = null;
  removeCustomTheme(PREVIEW_ID);
  if (options.repaint !== false) applyAndCache(saver.appearance());
}

export function isPreviewing(): boolean {
  return preview !== null;
}

/** The look ids that point at a theme, for Delete and Undo. */
export function slotsUsing(
  appearance: Appearance,
  id: string,
): Array<"lightThemeId" | "darkThemeId"> {
  const ref = customRef(id);
  const out: Array<"lightThemeId" | "darkThemeId"> = [];
  if (appearance.lightThemeId === ref) out.push("lightThemeId");
  if (appearance.darkThemeId === ref) out.push("darkThemeId");
  return out;
}

/** Downloads a theme as `<name>.kivotheme.json`. */
export function downloadText(fileName: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export type { CustomTheme };

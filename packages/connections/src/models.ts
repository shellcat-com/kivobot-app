// Model lists: the user's favourite and hidden flags merged in, and the short list helpers use.

import { type ModelInfo, ModelInfoSchema } from "@kivobot/contracts";
import type { ModelPrefs } from "@kivobot/core/ports";

/** At most this many models in a short list (T25 helpers). */
export const SHORT_LIST_MAX = 8;

/** Keeps only valid models with known fields, each id once. */
export function cleanModels(raw: readonly unknown[]): ModelInfo[] {
  const seen = new Set<string>();
  const out: ModelInfo[] = [];
  for (const row of raw) {
    const parsed = ModelInfoSchema.safeParse(row);
    if (!parsed.success || seen.has(parsed.data.id)) continue;
    seen.add(parsed.data.id);
    out.push(parsed.data);
  }
  return out;
}

/** The list with the stored flags applied. A model without a stored flag keeps the engine's. */
export function mergePrefs(models: readonly ModelInfo[], prefs: ModelPrefs): ModelInfo[] {
  return models.map((m) => {
    const pref = prefs[m.id];
    return pref ? { ...m, favorite: pref.favorite, hidden: pref.hidden } : { ...m };
  });
}

/**
 * The prefs after one change. `engine` is the model as the engine reported it, before any
 * stored flag. A model whose flags end up equal to the engine's is dropped from the map.
 */
export function applyPref(
  prefs: ModelPrefs,
  modelId: string,
  change: { favorite?: boolean; hidden?: boolean },
  engine: Pick<ModelInfo, "favorite" | "hidden"> | null,
): ModelPrefs {
  const base = { favorite: engine?.favorite ?? false, hidden: engine?.hidden ?? false };
  const before = prefs[modelId] ?? base;
  const after = {
    favorite: change.favorite ?? before.favorite,
    hidden: change.hidden ?? before.hidden,
  };
  const next = { ...prefs };
  if (after.favorite === base.favorite && after.hidden === base.hidden) delete next[modelId];
  else next[modelId] = after;
  return next;
}

export interface ShortModelList {
  models: ModelInfo[];
  /** How many visible models were left out. */
  more: number;
}

/**
 * Without a search: the favourites, then the default, at most eight. With a search: the models
 * whose id or label holds every word, at most eight. Hidden models never appear.
 */
export function shortList(models: readonly ModelInfo[], search?: string): ShortModelList {
  const visible = models.filter((m) => !m.hidden);
  let picked: ModelInfo[];
  const words = (search ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length > 0) {
    picked = visible.filter((m) => {
      const hay = `${m.id} ${m.label}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  } else {
    picked = visible.filter((m) => m.favorite);
    const fallback = visible.find((m) => m.isDefault) ?? (picked.length === 0 ? visible[0] : null);
    if (fallback && !picked.includes(fallback)) picked.push(fallback);
  }
  const chosen = picked.slice(0, SHORT_LIST_MAX);
  return { models: chosen, more: visible.length - chosen.length };
}

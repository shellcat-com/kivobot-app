import type { BotTemplate } from "@kivobot/contracts";

/** The chips of the gallery (master plan 8.8), in order. "all" shows every template. */
export const CATEGORY_CHIPS = ["all", "work", "code", "research", "writing", "personal"] as const;
export type CategoryChip = (typeof CATEGORY_CHIPS)[number];

/**
 * The templates that match a category chip and a search. The search reads the name and the
 * one-line summary, ignores case, and needs every word to appear.
 */
export function filterTemplates(
  templates: readonly BotTemplate[],
  category: CategoryChip,
  query: string,
): BotTemplate[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  return templates.filter((t) => {
    if (category !== "all" && t.category !== category) return false;
    const haystack = `${t.name} ${t.summary}`.toLowerCase();
    return words.every((w) => haystack.includes(w));
  });
}

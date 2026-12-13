import type { ModelInfo } from "@kivobot/contracts";

/** The picker's list: hidden models left out, starred ones first, then the provider's order. */
export function pickerModels(models: readonly ModelInfo[]): ModelInfo[] {
  return models
    .map((m, i) => ({ m, i }))
    .filter(({ m }) => !m.hidden)
    .sort((a, b) => Number(b.m.favorite) - Number(a.m.favorite) || a.i - b.i)
    .map(({ m }) => m);
}

/** The effort to keep when the model changes: the current one if the new model has it. */
export function effortFor(model: ModelInfo | null, effort: string | null): string | null {
  if (effort === null || model === null) return null;
  return model.efforts.includes(effort) ? effort : null;
}

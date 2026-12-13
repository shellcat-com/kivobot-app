import type { BotTemplate } from "@kivobot/contracts";
import { TEMPLATES } from "./library";

/** `templates.list`: every template, in gallery order. */
export function listTemplates(): BotTemplate[] {
  return [...TEMPLATES];
}

export function getTemplate(id: string): BotTemplate | null {
  return TEMPLATES.find((t) => t.id === id) ?? null;
}

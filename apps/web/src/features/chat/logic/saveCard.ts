import type { Approval } from "@kivobot/contracts";

// A card from one of KivoBot's own create tools (routine_create, and team_create_bot for a
// new bot) asks to save something, not to run something. It reads "Save" and "Don't save"
// (master plan 5.1, J12). The daemon marks such a card with the origin `save` (M2, T46).

export function isSaveCard(approval: Pick<Approval, "origin">): boolean {
  return approval.origin === "save";
}

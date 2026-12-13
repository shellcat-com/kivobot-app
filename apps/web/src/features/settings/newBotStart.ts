import type { Connection, NewBotDefaults } from "@kivobot/contracts";
import { bestReady, notReadyReason } from "../connections/status";

// Where a new bot starts (T35): read by the create-bot dialog and the template gallery.

/**
 * The provider a new bot starts on: the one in Settings while it is ready, else the best
 * ready one. The create-bot dialog and the template gallery use it.
 */
export function startingConnection(
  connections: Connection[],
  defaults: NewBotDefaults | undefined,
): Connection | null {
  const chosen = defaults?.connectionId
    ? connections.find((c) => c.id === defaults.connectionId)
    : undefined;
  if (chosen && notReadyReason(chosen) === null) return chosen;
  return bestReady(connections);
}

/** The model a new bot on `connectionId` starts with: the default model, on its provider only. */
export function startingModel(
  connectionId: string | null,
  defaults: NewBotDefaults | undefined,
): string | undefined {
  if (!defaults?.model || connectionId === null || connectionId !== defaults.connectionId)
    return undefined;
  return defaults.model;
}

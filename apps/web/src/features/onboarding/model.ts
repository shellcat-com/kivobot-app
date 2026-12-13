import type { Avatar, Connection, ModelInfo } from "@kivobot/contracts";
import { DEFAULT_FREE_MODEL } from "../connections/status";

/** The primary bot's name and look. The user can change both later. */
export const PRIMARY_BOT = { name: "Kivo", avatar: { shape: "crane", color: "teal" } as Avatar };

/**
 * The model to start the primary bot on. OpenCode starts on a free model (J1): the default
 * free model when the list has it, else the first free one. Others use the engine's default.
 */
export function primaryModelFor(connection: Connection, models: ModelInfo[]): string | null {
  if (connection.preset !== "opencode") return null;
  const free = models.filter((m) => m.tags.includes("free") && !m.hidden);
  return (
    free.find((m) => m.id === DEFAULT_FREE_MODEL)?.id ??
    free.find((m) => m.isDefault)?.id ??
    free[0]?.id ??
    DEFAULT_FREE_MODEL
  );
}

export const FIRST_RUN_STEPS = ["welcome", "engines", "name", "primary"] as const;
export type FirstRunStep = (typeof FIRST_RUN_STEPS)[number];

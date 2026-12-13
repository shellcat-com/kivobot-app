import type { AppToolEffect, AppToolLevel } from "@kivobot/contracts";

/** The hints an MCP server may give for a tool. They are hints, never promises. */
export interface ToolHints {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

/**
 * The effect mark for a tool, from the server's hints (master plan 4.17). A tool the server
 * marks read-only reads. A tool it marks as not read-only, or as destructive, changes
 * something. With no mark the effect is unknown.
 */
export function effectFromHints(hints: ToolHints | undefined | null): AppToolEffect {
  if (hints?.readOnlyHint === true) return "read";
  if (hints?.readOnlyHint === false || hints?.destructiveHint === true) return "change";
  return "unknown";
}

/** A tool that reads starts at Always allow. Every other tool starts at Ask first. */
export function defaultLevelFor(effect: AppToolEffect, alwaysAsk = false): AppToolLevel {
  if (alwaysAsk) return "ask_first";
  return effect === "read" ? "always_allow" : "ask_first";
}

/**
 * The level a tool should have after its effect mark changes. A level the user never moved
 * (it equals the default for the old mark) follows the new default. A level the user chose
 * stays, except that a tool that always asks never keeps Always allow.
 */
export function nextLevel(input: {
  stored: { level: AppToolLevel; effect: AppToolEffect } | null;
  effect: AppToolEffect;
  alwaysAsk: boolean;
}): AppToolLevel {
  const fresh = defaultLevelFor(input.effect, input.alwaysAsk);
  const { stored } = input;
  if (!stored) return fresh;
  let level = stored.level;
  if (stored.effect !== input.effect && level === defaultLevelFor(stored.effect)) level = fresh;
  if (input.alwaysAsk && level === "always_allow") level = "ask_first";
  return level;
}

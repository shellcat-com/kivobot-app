// The engines this build looks for (master plan 4.11). Each one gets a row in Providers,
// even when it is not installed. The id is a plain word and doubles as the connection id and
// as the `preset` that `connections.add` takes.

import type { EngineKind } from "@kivobot/contracts";
import { PRESETS } from "@kivobot/engine-acp";

export interface CatalogEntry {
  /** The connection id, and the word `connections.add` takes. */
  id: string;
  kind: EngineKind;
  /** The ACP preset, or null for an engine without presets. */
  preset: string | null;
  /** The name shown before the first probe has run. */
  label: string;
}

export const BUILD_CATALOG: readonly CatalogEntry[] = [
  { id: "claude", kind: "claude", preset: null, label: "Claude Code" },
  { id: "codex", kind: "codex", preset: null, label: "Codex" },
  { id: "opencode", kind: "acp", preset: "opencode", label: PRESETS.opencode.label },
  { id: "cursor", kind: "acp", preset: "cursor", label: PRESETS.cursor.label },
  { id: "grok", kind: "acp", preset: "grok", label: PRESETS.grok.label },
  // T40. A custom agent is not here: the user adds each one with its own path.
  ...(["gemini", "goose", "qwen", "kimi", "copilot", "kiro", "antigravity", "hermes"] as const).map(
    (id): CatalogEntry => ({ id, kind: "acp", preset: id, label: PRESETS[id].label }),
  ),
];

/** The catalog entry for a connection id, or null for a connection outside it (a mock). */
export function catalogEntry(
  id: string,
  catalog: readonly CatalogEntry[] = BUILD_CATALOG,
): CatalogEntry | null {
  return catalog.find((entry) => entry.id === id) ?? null;
}

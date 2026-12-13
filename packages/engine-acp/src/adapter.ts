// The ACP adapter: one EngineAdapter per preset, all of kind "acp". SessionContext does not
// name a preset, so the registry picks the adapter by `connection.preset`.

import type { Connection, ModelInfo } from "@kivobot/contracts";
import type { EngineAdapter, ProbeTarget, SessionContext } from "@kivobot/engine-kit";
import { stripKeyVars } from "@kivobot/engine-kit/process";
import type { DiscoverMcp } from "./opencode/discover";
import { ForeignMcpCache } from "./opencode/mcp-check";
import { type AcpPreset, PRESET_IDS, PRESETS, type PresetId } from "./presets";
import { probe } from "./probe";
import { type AcpSession, openAcpSession } from "./session";

/** How long `opencode models` may take, in milliseconds. */
const MODELS_TIMEOUT_MS = 30_000;

/** The user's MCP server names seen in sessions, shared by every adapter in this process. */
const sharedForeignMcp = new ForeignMcpCache();

export interface AcpAdapterOptions {
  preset: PresetId;
  /** How long openSession waits for the agent to start. */
  startTimeoutMs?: number;
  /** Sees every ACP message, redacted. For recording transcripts in tests and the live smoke. */
  onMessage?: (dir: "in" | "out", msg: unknown) => void;
  /** For tests. Default: one cache for the whole process. */
  foreignMcp?: ForeignMcpCache;
  /** For tests. Default: a short-lived OpenCode process lists the user's MCP servers. */
  discoverMcp?: DiscoverMcp;
}

export interface AcpAdapter extends EngineAdapter {
  kind: "acp";
  preset: AcpPreset;
  openSession(ctx: SessionContext): Promise<AcpSession>;
}

export function createAcpAdapter(options: AcpAdapterOptions): AcpAdapter {
  const preset = PRESETS[options.preset];
  const foreignMcp = options.foreignMcp ?? sharedForeignMcp;
  return {
    kind: "acp",
    preset,

    probe(target: ProbeTarget) {
      return probe({ ...target, preset: target.preset ?? preset.id });
    },

    async listModels(connection: Connection): Promise<ModelInfo[]> {
      const env = stripKeyVars(process.env);
      const binaryPath =
        connection.binaryPath ?? Bun.which(preset.command, { PATH: env.PATH ?? "" });
      if (!binaryPath) return [];
      return preset.models({ binaryPath, env, timeoutMs: MODELS_TIMEOUT_MS });
    },

    signInCommand(connection: Connection) {
      // A custom agent has no sign-in command KivoBot knows.
      if (preset.signIn.length === 0) return null;
      const [command, ...args] = preset.signIn;
      return { argv: [connection.binaryPath ?? (command as string), ...args] };
    },

    async openSession(ctx: SessionContext) {
      const binaryPath = ctx.binaryPath ?? Bun.which(preset.command, { PATH: ctx.env.PATH ?? "" });
      if (!binaryPath) throw new Error(`${preset.label} is not installed.`);
      return openAcpSession({
        ctx,
        preset,
        binaryPath,
        foreignMcp,
        discoverMcp: options.discoverMcp,
        startTimeoutMs: options.startTimeoutMs,
        onMessage: options.onMessage,
      });
    },
  };
}

/** One adapter for each preset of this build, by preset id. */
export function createAcpAdapters(
  options: Omit<AcpAdapterOptions, "preset"> = {},
): Record<PresetId, AcpAdapter> {
  return Object.fromEntries(
    PRESET_IDS.map((id) => [id, createAcpAdapter({ ...options, preset: id })]),
  ) as Record<PresetId, AcpAdapter>;
}

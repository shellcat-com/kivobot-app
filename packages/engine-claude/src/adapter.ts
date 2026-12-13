// The Claude Code adapter: EngineAdapter on the user's installed `claude`, through the Agent SDK.

import { query, type ModelInfo as SdkModelInfo } from "@anthropic-ai/claude-agent-sdk";
import type { Connection, ModelInfo } from "@kivobot/contracts";
import type { EngineAdapter, ProbeTarget, SessionContext } from "@kivobot/engine-kit";
import { stripKeyVars } from "@kivobot/engine-kit/process";
import { childEnv } from "./options";
import { BINARY_NAME, probe, runShort } from "./probe";
import { type ClaudeSession, openClaudeSession } from "./session";
import { createSpawner } from "./spawn";
import { parseVersion } from "./version";

export interface ClaudeAdapterOptions {
  /** How long openSession waits for Claude Code to start. */
  startTimeoutMs?: number;
  /**
   * Passed to every session. For recording transcripts in tests and the live smoke. Messages
   * arrive redacted, without the account's claude.ai connectors.
   */
  onMessage?: (dir: "in" | "out", msg: unknown) => void;
}

export interface ClaudeAdapter extends EngineAdapter {
  kind: "claude";
  openSession(ctx: SessionContext): Promise<ClaudeSession>;
}

export function createClaudeAdapter(options: ClaudeAdapterOptions = {}): ClaudeAdapter {
  // Versions are read once per binary path.
  const versions = new Map<string, string | null>();

  const versionOf = async (binaryPath: string, env: Record<string, string>) => {
    if (versions.has(binaryPath)) return versions.get(binaryPath) ?? null;
    const out = await runShort([binaryPath, "--version"], env, 10_000).catch(() => null);
    const version = out && out.code === 0 ? parseVersion(out.stdout) : null;
    versions.set(binaryPath, version);
    return version;
  };

  return {
    kind: "claude",

    async probe(target: ProbeTarget) {
      const result = await probe(target);
      if (result.binaryPath) versions.set(result.binaryPath, result.version);
      return result;
    },

    async listModels(connection: Connection) {
      const binaryPath = connection.binaryPath ?? Bun.which(BINARY_NAME);
      if (!binaryPath) return [];
      return listModels(binaryPath, connection.billing);
    },

    signInCommand(connection: Connection) {
      return { argv: [connection.binaryPath ?? BINARY_NAME, "auth", "login"] };
    },

    async openSession(ctx: SessionContext) {
      // The connection's resolved binary, else `claude` on the session's PATH.
      const binaryPath = ctx.binaryPath ?? Bun.which(BINARY_NAME, { PATH: ctx.env.PATH ?? "" });
      if (!binaryPath) throw new Error("Claude Code is not installed.");
      const version = await versionOf(binaryPath, childEnv(ctx.env));
      return openClaudeSession({
        ctx,
        binaryPath,
        version,
        startTimeoutMs: options.startTimeoutMs,
        onMessage: options.onMessage,
      });
    },
  };
}

/**
 * Reads the model list from Claude Code's `supportedModels()`. Starts Claude Code with no
 * prompt and closes it again. No model request is made.
 */
export async function listModels(
  binaryPath: string,
  billing: Connection["billing"],
): Promise<ModelInfo[]> {
  let pgidKill: (() => Promise<void>) | null = null;
  // An input that stays open until the list is read. An empty one would end the session first.
  let release = () => {};
  const held = new Promise<void>((resolve) => {
    release = resolve;
  });
  const input: AsyncIterable<never> = {
    [Symbol.asyncIterator]: () => ({
      next: () => held.then(() => ({ value: undefined as never, done: true })),
    }),
  };
  const q = query({
    prompt: input,
    options: {
      pathToClaudeCodeExecutable: binaryPath,
      spawnClaudeCodeProcess: createSpawner((p) => {
        pgidKill = () => p.killGroup(1000);
      }),
      env: childEnv(stripKeyVars(process.env)),
      settingSources: [],
      strictMcpConfig: true,
      settings: { disableClaudeAiConnectors: true },
      permissionMode: "default",
      mcpServersDelivery: "argv",
    },
  });
  try {
    const rows = await q.supportedModels();
    return rows.map((row) => toModelInfo(row, billing));
  } finally {
    release();
    q.close();
    const kill = pgidKill as (() => Promise<void>) | null;
    if (kill) await kill().catch(() => {});
  }
}

export function toModelInfo(row: SdkModelInfo, billing: Connection["billing"]): ModelInfo {
  return {
    id: row.value,
    label: row.displayName || row.value,
    efforts: [...(row.supportedEffortLevels ?? [])],
    defaultEffort: null,
    isDefault: row.value === "default",
    tags: [billing === "api_key" ? "paid" : "plan"],
    note: row.description || null,
    favorite: false,
    hidden: false,
  };
}

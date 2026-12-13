// Finds the names of the user's own MCP servers before the first bot session, so that
// session can turn each one off from the start.
//
// It starts a separate, short-lived `opencode acp --pure` in an empty temporary folder, with
// no KivoBot server, no bot prompt, and no session. After `initialize`, `GET /mcp` on
// OpenCode's local server lists every server the user's config adds. OpenCode connects to
// each one to report its state, as Codex does when it lists them, so this runs at most once
// in 10 minutes per binary (see ForeignMcpCache). Only the names are kept. No model request
// is made, and the user's config files are never opened.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { groupAlive, killTree, spawnEngine } from "@kivobot/engine-kit/process";
import {
  KIVOBOT_SERVER,
  NO_PROJECT_INSTRUCTIONS,
  OPENCODE_BOT_ENV,
  OPENCODE_DROP_ENV,
} from "./config";
import { freePort, randomPassword, readMcpStatus } from "./mcp-check";

/** How long discovery may take. OpenCode waits for each server to connect or time out. */
export const DISCOVERY_TIMEOUT_MS = 60_000;

export interface DiscoverInput {
  binaryPath: string;
  /** The bot session's environment. It decides which config OpenCode reads. */
  env: Record<string, string>;
  timeoutMs: number;
}

export type DiscoverMcp = (input: DiscoverInput) => Promise<string[] | null>;

/** The argv of the discovery process. */
export function discoveryArgv(binaryPath: string, cwd: string, port: number): string[] {
  return [
    binaryPath,
    "acp",
    "--pure",
    "--cwd",
    cwd,
    "--port",
    String(port),
    "--hostname",
    "127.0.0.1",
  ];
}

/** The environment of the discovery process: the bot's, with the same switches, and no KivoBot server. */
export function discoveryEnv(
  env: Record<string, string>,
  password: string,
): Record<string, string> {
  const out: Record<string, string> = {};
  const drop = new Set<string>(OPENCODE_DROP_ENV);
  for (const [name, value] of Object.entries(env)) if (!drop.has(name)) out[name] = value;
  return {
    ...out,
    ...OPENCODE_BOT_ENV,
    ...NO_PROJECT_INSTRUCTIONS,
    OPENCODE_SERVER_PASSWORD: password,
    OPENCODE_CONFIG_CONTENT: JSON.stringify({ $schema: "https://opencode.ai/config.json" }),
  };
}

/** The user's MCP server names, sorted, without `kivobot`. null when they could not be read. */
export const discoverMcpNames: DiscoverMcp = async (input) => {
  const deadline = Date.now() + input.timeoutMs;
  const cwd = mkdtempSync(join(tmpdir(), "kivo-opencode-mcp-"));
  const port = freePort();
  const password = randomPassword();
  const proc = spawnEngine({
    argv: discoveryArgv(input.binaryPath, cwd, port),
    cwd,
    env: discoveryEnv(input.env, password),
  });
  try {
    if (!(await initialized(proc, deadline))) return null;
    const status = await readMcpStatus({
      port,
      password,
      cwd,
      timeoutMs: Math.max(1_000, deadline - Date.now()),
    });
    if (!status) return null;
    return Object.keys(status)
      .filter((name) => name !== KIVOBOT_SERVER)
      .sort();
  } finally {
    await proc.kill(1_000).catch(() => {});
    if (groupAlive(proc.pid))
      await killTree(proc.pid, { graceMs: 500, ownChild: true }).catch(() => {});
    rmSync(cwd, { recursive: true, force: true });
  }
};

/** Sends ACP `initialize` and waits for its answer, so OpenCode's local server is up. */
async function initialized(
  proc: ReturnType<typeof spawnEngine>,
  deadline: number,
): Promise<boolean> {
  const answer = (async () => {
    for await (const line of proc.lines()) {
      try {
        // Any answer means the local server is up. The session checks the protocol version.
        const msg = JSON.parse(line) as { id?: unknown; result?: unknown };
        if (msg.id === 1) return msg.result !== undefined;
      } catch {
        // A line that is not JSON.
      }
    }
    return false;
  })();
  try {
    proc.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: 1, clientCapabilities: {} },
      })}\n`,
    );
  } catch {
    return false;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), Math.max(0, deadline - Date.now()));
  });
  const ok = await Promise.race([answer, timeout]);
  clearTimeout(timer);
  return ok;
}

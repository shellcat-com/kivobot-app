// A bot sees only KivoBot's MCP server. OpenCode merges the user's own config into every
// session, MCP servers included (seen with a fake global config in T06). So each OpenCode
// session is checked: `opencode acp` runs OpenCode's local server on a port KivoBot picks,
// with a password KivoBot sets, and `GET /mcp` on it lists the session's MCP servers and
// their state. Only names and states are read. The user's config files are never opened.
//
// Before the first bot session, discover.ts lists the user's servers in a separate short-lived
// OpenCode process, and every bot session turns each one off with `mcp.<name>.enabled = false`.
// The check here then runs in each session: a server other than `kivobot` that is not
// `disabled` is foreign, and the session fails closed.

import { KIVOBOT_SERVER } from "./config";

export type McpStatusMap = Record<string, string>;

/** Asks OpenCode's local server for the MCP servers of `cwd`. null when it cannot be read. */
export async function readMcpStatus(input: {
  port: number;
  password: string;
  cwd: string;
  timeoutMs: number;
  fetchImpl?: typeof fetch;
}): Promise<McpStatusMap | null> {
  const doFetch = input.fetchImpl ?? fetch;
  const url = `http://127.0.0.1:${input.port}/mcp?directory=${encodeURIComponent(input.cwd)}`;
  try {
    const response = await doFetch(url, {
      headers: { Authorization: `Basic ${btoa(`opencode:${input.password}`)}` },
      signal: AbortSignal.timeout(input.timeoutMs),
    });
    if (!response.ok) return null;
    return parseMcpStatus(await response.json());
  } catch {
    return null;
  }
}

/** `{ name: { status } }` to `{ name: status }`. null when the shape is not that. */
export function parseMcpStatus(value: unknown): McpStatusMap | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const out: McpStatusMap = {};
  for (const [name, entry] of Object.entries(value)) {
    const status =
      typeof entry === "object" && entry !== null ? (entry as { status?: unknown }).status : null;
    out[name] = typeof status === "string" ? status : "unknown";
  }
  return out;
}

/** The servers in the map that are not KivoBot's and are not turned off. */
export function foreignServers(status: McpStatusMap): string[] {
  return Object.entries(status)
    .filter(([name, state]) => name !== KIVOBOT_SERVER && state !== "disabled")
    .map(([name]) => name)
    .sort();
}

/** How long discovered MCP server names are kept, as the Codex adapter does. */
export const MCP_NAMES_TTL_MS = 10 * 60 * 1000;

/**
 * The user's MCP server names, per OpenCode binary and config location, kept for 10 minutes.
 * Kept in memory only. Turning off a server the user has since removed does no harm:
 * OpenCode ignores the name.
 */
export class ForeignMcpCache {
  private readonly entries = new Map<string, { names: Set<string>; at: number }>();
  private readonly running = new Map<string, Promise<string[] | null>>();

  constructor(
    private readonly ttlMs = MCP_NAMES_TTL_MS,
    private readonly now: () => number = Date.now,
  ) {}

  /** The names for `key`, or undefined when there are none or they are too old. */
  get(key: string): string[] | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (this.now() - entry.at >= this.ttlMs) {
      this.entries.delete(key);
      return undefined;
    }
    return [...entry.names].sort();
  }

  set(key: string, names: readonly string[]): void {
    this.entries.set(key, { names: new Set(clean(names)), at: this.now() });
  }

  /** Adds names a session saw to a fresh entry. Returns true when at least one was new. */
  add(key: string, names: readonly string[]): boolean {
    const entry = this.entries.get(key);
    if (!entry) {
      this.set(key, names);
      return clean(names).length > 0;
    }
    const before = entry.names.size;
    for (const name of clean(names)) entry.names.add(name);
    return entry.names.size > before;
  }

  delete(key: string): void {
    this.entries.delete(key);
  }

  /**
   * The names for `key`. When there are none, or they are too old, runs `discover` once, even
   * if several sessions ask at the same time. null when discovery failed. Nothing is kept then.
   */
  async resolve(key: string, discover: () => Promise<string[] | null>): Promise<string[] | null> {
    const cached = this.get(key);
    if (cached) return cached;
    let run = this.running.get(key);
    if (!run) {
      run = discover()
        .catch(() => null)
        .then((names) => {
          if (names) this.set(key, names);
          return names ? clean(names).sort() : null;
        })
        .finally(() => this.running.delete(key));
      this.running.set(key, run);
    }
    return run;
  }
}

/** The cache key: the binary and every variable that decides which config OpenCode reads. */
export function mcpCacheKey(binaryPath: string, env: Record<string, string>): string {
  return JSON.stringify([
    binaryPath,
    env.HOME ?? null,
    env.XDG_CONFIG_HOME ?? null,
    env.OPENCODE_CONFIG ?? null,
    env.OPENCODE_CONFIG_DIR ?? null,
  ]);
}

function clean(names: readonly string[]): string[] {
  return names.filter((name) => name !== KIVOBOT_SERVER);
}

/** A free TCP port on 127.0.0.1, for OpenCode's local server. */
export function freePort(): number {
  const listener = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: { data() {} },
  });
  const port = listener.port;
  listener.stop(true);
  return port;
}

/** A random password for OpenCode's local server, so no other process on the Mac can use it. */
export function randomPassword(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return Buffer.from(bytes).toString("base64url");
}

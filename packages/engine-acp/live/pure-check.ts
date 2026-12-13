// Live check, no model turn: under `--pure` the KivoBot MCP server and the mode's permission
// block still apply.
//   KIVO_LIVE=1 bun run packages/engine-acp/live/pure-check.ts
// It starts the real `opencode acp` with the exact argv and environment the adapter builds,
// sends `initialize` and `session/new`, then asks OpenCode's local server for the session's
// MCP servers (GET /mcp) and its resolved config (GET /config). Only KivoBot's keys are read
// from the config. Nothing about the user's own setup is printed but counts.
// Results go to .artifacts/t06/pure-check.json.

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PermissionMode } from "@kivobot/contracts";
import type { SessionContext } from "@kivobot/engine-kit";
import { spawnEngine, stripKeyVars } from "@kivobot/engine-kit/process";
import { KIVOBOT_TOOL_TIMEOUT_MS, permissionBlock } from "../src/opencode/config";
import { freePort, randomPassword } from "../src/opencode/mcp-check";
import { PRESETS } from "../src/presets";
import { childEnv } from "../src/session";

if (process.env.KIVO_LIVE !== "1") {
  console.log("pure-check skipped. Set KIVO_LIVE=1 to run it.");
  process.exit(0);
}

const ROOT = join(import.meta.dir, "../../..");
const ARTIFACTS = join(ROOT, ".artifacts/t06");
mkdirSync(ARTIFACTS, { recursive: true });
const MCP_PORT = 47168;
const MODE: PermissionMode = "ask";
const token = crypto.randomUUID();
const cwd = mkdtempSync(join(tmpdir(), "kivo-t06-pure-"));

const results: Array<{ check: string; ok: boolean; detail: string }> = [];
const check = (name: string, ok: boolean, detail: string) => {
  results.push({ check: name, ok, detail });
  console.log(`${ok ? "ok  " : "FAIL"} ${name} (${detail})`);
};

const mcpMethods: string[] = [];
const server = Bun.serve({
  port: MCP_PORT,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  async fetch(req) {
    if (req.headers.get("authorization") !== `Bearer ${token}`) {
      return new Response("unauthorized", { status: 401 });
    }
    if (req.method !== "POST") return new Response(null, { status: 405 });
    const body = (await req.json()) as { id?: number; method: string };
    mcpMethods.push(body.method);
    if (body.id === undefined) return new Response(null, { status: 202 });
    const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id: body.id, result });
    if (body.method === "initialize") {
      return reply({
        protocolVersion: "2025-06-18",
        capabilities: { tools: {} },
        serverInfo: { name: "kivobot", version: "0.0.0" },
      });
    }
    if (body.method === "tools/list") {
      return reply({
        tools: [
          { name: "echo", description: "Echo.", inputSchema: { type: "object", properties: {} } },
        ],
      });
    }
    return Response.json({ jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "nf" } });
  },
});

const binaryPath = Bun.which("opencode") ?? "";
const ctx: SessionContext = {
  botId: "pure-check",
  cwd,
  resumeId: null,
  binaryPath,
  model: "opencode/deepseek-v4.1-flash-free",
  effort: null,
  mode: MODE,
  instructions: "You are a KivoBot test bot.",
  loadProjectInstructions: false,
  mcp: { url: `http://127.0.0.1:${MCP_PORT}/mcp`, token, bridgeCommand: [] },
  env: stripKeyVars(process.env),
  onExit: () => {},
};
const input = { ctx, disabledMcp: [], port: freePort(), serverPassword: randomPassword() };
const argv = [binaryPath, ...PRESETS.opencode.args(input)];
check("argv has --pure", argv.includes("--pure"), argv.slice(1, 3).join(" "));

const proc = spawnEngine({ argv, cwd, env: childEnv(ctx.env, PRESETS.opencode, input) });
const waiting = new Map<number, (m: { result?: unknown; error?: unknown }) => void>();
void (async () => {
  for await (const line of proc.lines()) {
    try {
      const msg = JSON.parse(line) as { id?: number; result?: unknown; error?: unknown };
      if (typeof msg.id === "number") waiting.get(msg.id)?.(msg);
    } catch {
      // Not JSON.
    }
  }
})();
let nextId = 1;
const request = (method: string, params: unknown) =>
  new Promise<{ result?: unknown; error?: unknown }>((resolve) => {
    const id = nextId++;
    waiting.set(id, resolve);
    proc.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
  });
const local = (path: string) =>
  fetch(
    `http://127.0.0.1:${input.port}${path}${path.includes("?") ? "&" : "?"}directory=${encodeURIComponent(cwd)}`,
    {
      headers: { Authorization: `Basic ${btoa(`opencode:${input.serverPassword}`)}` },
    },
  ).then((r) => (r.ok ? r.json() : null));

try {
  const init = (await request("initialize", { protocolVersion: 1, clientCapabilities: {} })) as {
    result?: { protocolVersion?: number };
  };
  check(
    "initialize under --pure",
    init.result?.protocolVersion === 1,
    `protocolVersion ${init.result?.protocolVersion}`,
  );
  const created = (await request("session/new", { cwd, mcpServers: [] })) as {
    result?: { sessionId?: string; configOptions?: Array<{ id: string; currentValue?: string }> };
  };
  check("session/new under --pure", Boolean(created.result?.sessionId), "session opened");
  const model = created.result?.configOptions?.find((o) => o.id === "model")?.currentValue;
  check("model from the config", model === ctx.model, String(model));

  const mcp = (await local("/mcp")) as Record<string, { status?: string }> | null;
  const names = Object.keys(mcp ?? {});
  check(
    "kivobot MCP server connected",
    mcp?.kivobot?.status === "connected",
    String(mcp?.kivobot?.status),
  );
  check(
    "no other MCP server",
    names.filter((n) => n !== "kivobot").length === 0,
    `others ${names.length - 1}`,
  );
  check("OpenCode listed KivoBot's tools", mcpMethods.includes("tools/list"), mcpMethods.join(","));

  const config = (await local("/config")) as {
    permission?: Record<string, unknown>;
    mcp?: Record<string, { timeout?: number; enabled?: boolean; type?: string }>;
    agent?: Record<string, { prompt?: string }>;
  } | null;
  const expected = permissionBlock(MODE);
  const actual = Object.fromEntries(Object.keys(expected).map((k) => [k, config?.permission?.[k]]));
  check(
    "permission block applies",
    JSON.stringify(actual) === JSON.stringify(expected),
    JSON.stringify(actual),
  );
  const kivobot = config?.mcp?.kivobot;
  check(
    "kivobot server keeps the 5-minute limit",
    kivobot?.timeout === KIVOBOT_TOOL_TIMEOUT_MS &&
      kivobot?.enabled === true &&
      kivobot?.type === "remote",
    `timeout ${kivobot?.timeout}, enabled ${kivobot?.enabled}, type ${kivobot?.type}`,
  );
  check(
    "agent prompt applies",
    config?.agent?.build?.prompt === ctx.instructions,
    "build agent prompt",
  );
} catch (error) {
  check("pure check run", false, error instanceof Error ? error.message : String(error));
} finally {
  await proc.kill(2000).catch(() => {});
  server.stop(true);
  rmSync(cwd, { recursive: true, force: true });
  writeFileSync(join(ARTIFACTS, "pure-check.json"), `${JSON.stringify(results, null, 2)}\n`);
}
process.exit(results.every((r) => r.ok) ? 0 : 1);

// Does the user's installed Codex let a KivoBot tool through, with no card, in each mode?
// No model request: the thread talks to a fake model provider on 127.0.0.1, which answers the
// first request with a call to the KivoBot tool `ping` and the second with a short reply.
// The thread gets the adapter's real settings for the mode, plus that provider.
//
//   KIVO_LIVE=1 bun run packages/engine-codex/live/approval-gate.ts
//   ... approval-gate.ts --without-approve   control: leaves out default_tools_approval_mode
//
// Full auto is left out: KivoBot never starts it outside the one test that checks it.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { PermissionMode } from "@kivobot/contracts";
import type { EngineEvent } from "@kivobot/engine-kit";
import { stripKeyVars } from "@kivobot/engine-kit/process";
import { initialize, startAppServer } from "../src/app-server";
import { CodexMapper } from "../src/map";
import { threadStartParams } from "../src/thread-config";
import { PING_REPLY, startMcpTestServer } from "./mcp-test-server";

const MCP_PORT = 47150;
const MODEL_PORT = 47151;
const ROOT = join(import.meta.dir, "..", "..", "..");
const ARTIFACTS = join(ROOT, ".artifacts", "t05");
const MODES: PermissionMode[] = ["read_only", "ask", "auto_edit"];
const withoutApprove = process.argv.includes("--without-approve");

if (process.env.KIVO_LIVE !== "1") {
  console.log("approval-gate skipped. Set KIVO_LIVE=1 to run it.");
  process.exit(0);
}

/** A model provider that speaks just enough of the Responses API. */
function startFakeModel(port: number) {
  let requests = 0;
  const usage = {
    input_tokens: 1,
    output_tokens: 1,
    total_tokens: 2,
    input_tokens_details: { cached_tokens: 0 },
    output_tokens_details: { reasoning_tokens: 0 },
  };
  const server = Bun.serve({
    port,
    hostname: "127.0.0.1",
    async fetch(req) {
      if (!new URL(req.url).pathname.endsWith("/responses")) return Response.json({ data: [] });
      const body = (await req.json()) as { input?: unknown[] };
      requests += 1;
      const answered = JSON.stringify(body.input ?? []).includes("function_call_output");
      const item = answered
        ? {
            type: "message",
            id: "msg_1",
            role: "assistant",
            status: "completed",
            content: [{ type: "output_text", text: "finished", annotations: [] }],
          }
        : {
            type: "function_call",
            id: "fc_1",
            call_id: "call_1",
            namespace: "mcp__kivobot",
            name: "ping",
            arguments: "{}",
            status: "completed",
          };
      const response = { id: `resp_${requests}`, object: "response", usage };
      const events = [
        { type: "response.created", response: { ...response, status: "in_progress", output: [] } },
        { type: "response.output_item.done", output_index: 0, item },
        {
          type: "response.completed",
          response: { ...response, status: "completed", output: [item] },
        },
      ];
      const text = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
      return new Response(text, { headers: { "content-type": "text/event-stream" } });
    },
  });
  return { url: `http://127.0.0.1:${server.port}/v1`, stop: () => server.stop(true) };
}

interface ModeResult {
  mode: PermissionMode;
  approvalPolicy: unknown;
  reachedServer: boolean;
  serverRequests: string[];
  toolEnd: EngineEvent | null;
  ok: boolean;
}

async function checkMode(mode: PermissionMode, cwd: string, modelUrl: string): Promise<ModeResult> {
  const token = `gate-${crypto.randomUUID()}`;
  const mcp = startMcpTestServer(MCP_PORT, token);
  const serverRequests: string[] = [];
  const mapper = new CodexMapper();
  let toolEnd: EngineEvent | null = null;
  let ended: () => void = () => {};
  const turnEnded = new Promise<void>((resolve) => {
    ended = resolve;
  });
  const codex = Bun.which("codex");
  if (!codex) throw new Error("codex is not on PATH");
  const server = startAppServer({
    command: [codex],
    cwd,
    env: { ...stripKeyVars(process.env), KIVO_FAKE_MODEL_KEY: "not-a-secret" },
    onNotification: (method, params) => {
      for (const event of mapper.notification(method, params)) {
        if (event.type === "tool_end") toolEnd = event;
        if (event.type === "turn_end") ended();
      }
    },
    onServerRequest: (_id, method) => {
      // Any request here would be a card, or an elicitation for the KivoBot tool.
      serverRequests.push(method);
      return { error: { code: -32601, message: "approval-gate answers nothing" } };
    },
  });
  try {
    await initialize(server.rpc);
    const listed = await server.rpc.request<{
      data: Array<{ name: string; pluginId: string | null }>;
    }>("mcpServerStatus/list", { detail: "toolsAndAuthOnly" });
    const userServers = listed.data.filter((r) => !r.pluginId).map((r) => r.name);
    const params = threadStartParams({
      cwd,
      model: "fake-model",
      mode,
      instructions: "approval gate check",
      loadProjectInstructions: false,
      mcp: { url: mcp.url, token },
      userServers,
    });
    const config = params.config as Record<string, unknown>;
    if (withoutApprove) {
      const servers = config.mcp_servers as Record<string, Record<string, unknown>>;
      delete servers.kivobot?.default_tools_approval_mode;
    }
    config.model_provider = "kivobot_gate";
    config.model_providers = {
      kivobot_gate: {
        name: "kivobot_gate",
        base_url: modelUrl,
        wire_api: "responses",
        env_key: "KIVO_FAKE_MODEL_KEY",
        requires_openai_auth: false,
      },
    };
    let thread: { thread: { id: string } } | null = null;
    // A listed built-in server is refused as an entry. Drop it and try again, as the session does.
    for (let attempt = 0; attempt < 5 && !thread; attempt++) {
      try {
        thread = await server.rpc.request("thread/start", { ...params, ephemeral: true });
      } catch (error) {
        const name = /mcp_servers\.([^`]+)`/.exec(String(error))?.[1];
        const servers = config.mcp_servers as Record<string, unknown>;
        if (!name || !(name in servers) || name === "kivobot") throw error;
        delete servers[name];
      }
    }
    if (!thread) throw new Error("thread/start kept failing");
    const input = [{ type: "text", text: "call ping", text_elements: [] }];
    await server.rpc.request("turn/start", { threadId: thread.thread.id, input });
    await Promise.race([turnEnded, Bun.sleep(30_000)]);
    const end = toolEnd as EngineEvent | null;
    const reachedServer = mcp.calls.length === 1;
    const completed =
      end?.type === "tool_end" && end.status === "completed" && end.output === PING_REPLY;
    return {
      mode,
      approvalPolicy: params.approvalPolicy,
      reachedServer,
      serverRequests,
      toolEnd: end,
      ok: reachedServer && completed && serverRequests.length === 0,
    };
  } finally {
    server.rpc.close("done");
    await server.proc.kill(2000);
    mcp.stop();
  }
}

const cwd = join(ROOT, ".kivobot-dev", "t05", "gate");
rmSync(cwd, { recursive: true, force: true });
mkdirSync(cwd, { recursive: true });
mkdirSync(ARTIFACTS, { recursive: true });
const model = startFakeModel(MODEL_PORT);
const results: ModeResult[] = [];
try {
  for (const mode of MODES) {
    const result = await checkMode(mode, cwd, model.url);
    results.push(result);
    const end = result.toolEnd as { status?: string; output?: string } | null;
    console.log(
      `${result.ok ? "ok  " : "FAIL"} ${mode} (policy ${JSON.stringify(result.approvalPolicy)}): ` +
        `tool ${end?.status ?? "none"} "${end?.output ?? ""}", ` +
        `server requests ${result.serverRequests.length}`,
    );
  }
} finally {
  model.stop();
  rmSync(cwd, { recursive: true, force: true });
}
const out = withoutApprove ? "approval-gate-without-approve.json" : "approval-gate.json";
writeFileSync(join(ARTIFACTS, out), JSON.stringify(results, null, 2));
const failed = results.some((r) => !r.ok);
console.log(failed ? "approval-gate FAILED" : "approval-gate ok");
process.exit(failed ? 1 : 0);

// Live smoke test of the Claude adapter on the user's own Claude Code. Opt-in:
//   KIVO_LIVE=1 bun run live:claude
// Three short turns on Haiku 5.5 in Ask first mode:
//   1. a plain reply streams text
//   2. `echo hi > approval-probe.txt` raises an approval card before it runs
//   3. a KivoBot tool runs with no card
// With --first-turn-only it runs turn 1 alone.
// It also checks that the session sees only KivoBot's MCP server and the allowed built-in tools. Counts only are printed:
// no connector name, no account detail. The redacted transcript and a summary go to .artifacts/t04/.

import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import type { EngineEvent, SessionContext } from "@kivobot/engine-kit";
import { groupAlive, stripKeyVars } from "@kivobot/engine-kit/process";
import { createRecorder } from "@kivobot/engine-kit/replay";
import { createClaudeAdapter } from "../src/adapter";
import { foreignMcp } from "../src/map";
import { BOT_TOOLS } from "../src/options";

if (process.env.KIVO_LIVE !== "1") {
  console.log("live:claude skipped. Set KIVO_LIVE=1 to run it.");
  process.exit(0);
}

const ROOT = join(import.meta.dir, "../../..");
const ARTIFACTS = join(ROOT, ".artifacts/t04");
const CWD = join(ROOT, ".kivobot-dev/t04/live-cwd");
const PORT = 47140;
const MAX_TURNS = 3;
/** --first-turn-only: run the plain turn and the init checks, nothing else. */
const firstTurnOnly = process.argv.includes("--first-turn-only");
class Stop extends Error {}
mkdirSync(ARTIFACTS, { recursive: true });
mkdirSync(CWD, { recursive: true });

const token = crypto.randomUUID();
const recorder = createRecorder({ home: homedir(), user: userInfo().username, secrets: [token] });
const checks: Array<{ check: string; ok: boolean; detail?: string }> = [];
const check = (name: string, ok: boolean, detail?: string): void => {
  checks.push({ check: name, ok, ...(detail ? { detail } : {}) });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
};

// ---- A tiny KivoBot MCP server with one tool, `echo` ----

const mcpCalls: Array<{ method: string; bearerOk: boolean; tool?: string }> = [];
const server = Bun.serve({
  port: PORT,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  async fetch(req) {
    const bearerOk = req.headers.get("authorization") === `Bearer ${token}`;
    if (!bearerOk) return new Response("unauthorized", { status: 401 });
    if (req.method !== "POST") return new Response(null, { status: 405 });
    const body = (await req.json()) as { id?: number; method: string; params?: unknown };
    const params = (body.params ?? {}) as { name?: string; arguments?: { text?: string } };
    mcpCalls.push({ method: body.method, bearerOk, ...(params.name ? { tool: params.name } : {}) });
    recorder.record("note", { mcp: body.method, bearerOk, tool: params.name });
    if (body.id === undefined) return new Response(null, { status: 202 });
    const reply = (result: unknown) => Response.json({ jsonrpc: "2.0", id: body.id, result });
    switch (body.method) {
      case "initialize":
        return reply({
          protocolVersion: "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "kivobot", version: "0.0.0" },
        });
      case "tools/list":
        return reply({
          tools: [
            {
              name: "echo",
              description: "Returns the text it is given.",
              inputSchema: {
                type: "object",
                properties: { text: { type: "string" } },
                required: ["text"],
              },
            },
          ],
        });
      case "tools/call":
        return reply({ content: [{ type: "text", text: String(params.arguments?.text ?? "") }] });
      default:
        return Response.json({
          jsonrpc: "2.0",
          id: body.id,
          error: { code: -32601, message: "not found" },
        });
    }
  },
});

// ---- The adapter ----

let turns = 0;
const recordedInit: unknown[] = [];
const toolSearchCalls: string[] = [];
const adapter = createClaudeAdapter({
  onMessage(dir, msg) {
    recorder.record(dir, msg);
    const m = msg as { type?: string; subtype?: string; message?: { content?: unknown[] } };
    if (m.type === "system" && m.subtype === "init") recordedInit.push(msg);
    if (m.type === "assistant" && Array.isArray(m.message?.content)) {
      for (const block of m.message.content as Array<{ type?: string; name?: string }>) {
        if (block.type === "tool_use" && block.name === "ToolSearch") toolSearchCalls.push("x");
      }
    }
  },
});

const env = stripKeyVars(process.env);
const probe = await adapter.probe({
  preset: null,
  path: env.PATH ?? "",
  binaryPathOverride: null,
  env,
  timeoutMs: 15_000,
});
check("probe finds a signed-in Claude Code", probe.state === "connected", `${probe.version}`);
check(
  "probe returns no account fields",
  !/@|org|email|token/i.test(JSON.stringify(probe)),
  `keys: ${Object.keys(probe).join(",")}`,
);
if (probe.state !== "connected") {
  server.stop(true);
  process.exit(1);
}

const models = await adapter.listModels({
  ...(probe as object),
  binaryPath: probe.binaryPath,
} as never);
check(
  "listModels has Haiku with effort levels",
  models.some((m) => m.id === "haiku" && m.efforts.length > 0),
  `${models.length} models`,
);

const exits: unknown[] = [];
const ctx: SessionContext = {
  botId: "01KBOTLIVE0000000000000001",
  cwd: CWD,
  resumeId: null,
  binaryPath: probe.binaryPath,
  model: "haiku",
  effort: null,
  mode: "ask",
  instructions: "You are a KivoBot test bot. Keep replies very short.",
  loadProjectInstructions: false,
  mcp: { url: `http://127.0.0.1:${PORT}/mcp`, token, bridgeCommand: [] },
  env,
  onExit: (reason) => exits.push(reason),
};
const session = await adapter.openSession(ctx);
const pgid = session.pgid();
check("session started in its own process group", pgid !== null, `pgid set: ${pgid !== null}`);

async function turn(
  label: string,
  text: string,
  onEvent?: (e: EngineEvent) => Promise<void>,
): Promise<EngineEvent[]> {
  if (turns >= MAX_TURNS) throw new Error("turn limit reached");
  turns += 1;
  appendFileSync(
    join(ARTIFACTS, "live-turns.jsonl"),
    `${JSON.stringify({ at: new Date().toISOString(), engine: "claude", model: "haiku", label })}\n`,
  );
  const events: EngineEvent[] = [];
  for await (const e of session.runTurn({ context: "", text })) {
    events.push(e);
    await onEvent?.(e);
  }
  console.log(`turn ${label}: ${events.map((e) => e.type).join(" ")}`);
  return events;
}

try {
  // 1. A plain reply.
  const t1 = await turn("plain", "Reply with exactly: hello from kivobot");
  const reply = t1
    .filter((e) => e.type === "text_delta")
    .map((e) => e.text)
    .join("");
  check(
    "turn 1 streams text",
    t1.some((e) => e.type === "text_delta"),
    JSON.stringify(reply),
  );
  check(
    "turn 1 ends completed",
    t1.at(-1)?.type === "turn_end" && (t1.at(-1) as { status: string }).status === "completed",
  );

  // onMessage gets redacted messages, without connector entries. The check on the raw init is
  // the session's own guard: it fails the turn with foreign_mcp, so a completed turn 1 means
  // the raw init listed only kivobot.
  const init = recordedInit[0];
  const foreign = foreignMcp(init);
  const guarded = !t1.some((e) => e.type === "turn_end" && e.error?.code === "foreign_mcp");
  check(
    "init lists only the kivobot MCP server",
    guarded && foreign.servers === 0 && foreign.tools === 0,
    `guard passed ${guarded}, other servers ${foreign.servers}, other MCP tools ${foreign.tools}`,
  );
  const initServers = (init as { mcp_servers?: Array<{ name: string }> })?.mcp_servers ?? [];
  check(
    "init has the kivobot server connected",
    initServers.length === 1 && initServers[0]?.name === "kivobot",
  );

  const initTools = ((init as { tools?: unknown[] })?.tools ?? []).filter(
    (t): t is string => typeof t === "string",
  );
  const builtIn = initTools.filter((t) => !t.startsWith("mcp__"));
  const allowed: readonly string[] = BOT_TOOLS;
  const extra = builtIn.filter((t) => !allowed.includes(t));
  check(
    "init lists only allowed built-in tools",
    builtIn.length > 0 && extra.length === 0,
    `built-in: ${builtIn.join(",")}; not allowed: ${extra.length}`,
  );
  check("init still lists the KivoBot tool", initTools.includes("mcp__kivobot__echo"));

  if (firstTurnOnly) throw new Stop();

  // 2. Ask first: a command that changes a file raises a card before it runs. Commands that
  // Claude Code judges read-only, such as `echo hi`, run without one (accepted by the lead).
  const command = "echo hi > approval-probe.txt";
  let endedBeforeCard = false;
  let sawCard = false;
  const t2 = await turn(
    "approval",
    `Use the Bash tool to run exactly this command: ${command}\nThen reply with the single word: done`,
    async (e) => {
      if (e.type === "tool_end" && !sawCard) endedBeforeCard = true;
      if (e.type === "approval_request") {
        sawCard = true;
        await session.respondApproval(e.requestId, "allow");
      }
    },
  );
  const card = t2.find((e) => e.type === "approval_request");
  check(
    `Ask first asks before ${command}`,
    card?.type === "approval_request" &&
      card.toolKind === "shell" &&
      card.detail === command &&
      !endedBeforeCard,
    card?.type === "approval_request" ? `card: ${card.title}` : "no card",
  );
  const end2 = t2.find((e) => e.type === "tool_end");
  check("it runs after Allow", end2?.type === "tool_end" && end2.status === "completed");

  // 3. A KivoBot tool runs with no card.
  const t3 = await turn(
    "kivobot-tool",
    "Call the mcp__kivobot__echo tool with text set to ping. Then reply with the text it returned.",
    async (e) => {
      if (e.type === "approval_request") await session.respondApproval(e.requestId, "deny");
    },
  );
  check("a KivoBot tool raises no card", !t3.some((e) => e.type === "approval_request"));
  const end3 = t3.find((e) => e.type === "tool_end");
  check(
    "the KivoBot tool returns its text",
    end3?.type === "tool_end" && end3.status === "completed" && end3.output === "ping",
  );
  check(
    "the MCP server saw the bearer on every request",
    mcpCalls.length > 0 && mcpCalls.every((c) => c.bearerOk),
    `${mcpCalls.length} requests`,
  );
  check(
    "alwaysLoad: the tool was used without a ToolSearch step",
    toolSearchCalls.length === 0,
    `${toolSearchCalls.length} ToolSearch calls`,
  );
} catch (error) {
  if (!(error instanceof Stop)) throw error;
} finally {
  await session.dispose();
  check("dispose ends the process group", pgid === null || !groupAlive(pgid));
  check("onExit says disposed", JSON.stringify(exits) === '[{"kind":"disposed"}]');
  server.stop(true);
  recorder.save(join(ARTIFACTS, "live-transcript.jsonl"));
  const failed = checks.filter((c) => !c.ok);
  writeFileSync(
    join(ARTIFACTS, "live-summary.json"),
    `${JSON.stringify({ turns, model: "haiku", version: probe.version, checks }, null, 2)}\n`,
  );
  console.log(
    `\nturns used: ${turns}. ${failed.length === 0 ? "all checks ok" : `${failed.length} failed`}`,
  );
  process.exitCode = failed.length === 0 ? 0 : 1;
}

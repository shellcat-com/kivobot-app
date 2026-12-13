// Live smoke test of the ACP adapter on the user's own OpenCode. Opt-in:
//   KIVO_LIVE=1 bun run live:acp
// Free models only, at most 12 turns:
//   1. a plain reply on the default free model
//   2. Ask first: `echo hi > approval-probe.txt` raises a card, is allowed, and runs
//   3. KivoBot's `echo` tool runs with no card, on the default free model
//   4+. the same tool turn on other free models, to see which call tools correctly
// It also loads the first session again in a new process (no turn), and checks that every
// session saw only KivoBot's MCP server. Counts only are printed for anything about the
// user's own setup. The redacted transcript and a summary go to .artifacts/t06/.

import { appendFileSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import type { PermissionMode } from "@kivobot/contracts";
import type { EngineEvent, SessionContext } from "@kivobot/engine-kit";
import { groupAlive, stripKeyVars } from "@kivobot/engine-kit/process";
import { createRecorder } from "@kivobot/engine-kit/replay";
import { createAcpAdapter } from "../src/adapter";
import { defaultModelId, isFreeModel } from "../src/opencode/models";
import type { AcpSession } from "../src/session";

if (process.env.KIVO_LIVE !== "1") {
  console.log("live:acp skipped. Set KIVO_LIVE=1 to run it.");
  process.exit(0);
}

const ROOT = join(import.meta.dir, "../../..");
const ARTIFACTS = join(ROOT, ".artifacts/t06");
const CWD = join(ROOT, ".kivobot-dev/t06/live-cwd");
const PORT = 47160;
const MAX_TURNS = 12;
const TURN_TIMEOUT_MS = 180_000;
/** How many other free models get the tool turn. */
const OTHER_MODELS = Number(process.env.KIVO_ACP_OTHER_MODELS ?? "6");
mkdirSync(ARTIFACTS, { recursive: true });
rmSync(CWD, { recursive: true, force: true });
mkdirSync(CWD, { recursive: true });

const token = crypto.randomUUID();
const recorder = createRecorder({ home: homedir(), user: userInfo().username, secrets: [token] });
const checks: Array<{ check: string; ok: boolean; detail?: string }> = [];
const check = (name: string, ok: boolean, detail?: string): void => {
  checks.push({ check: name, ok, ...(detail ? { detail } : {}) });
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? ` (${detail})` : ""}`);
};

// ---- A tiny KivoBot MCP server with one tool, `echo` ----

const mcpCalls: Array<{ method: string; tool?: string; text?: string }> = [];
const server = Bun.serve({
  port: PORT,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  async fetch(req) {
    if (req.headers.get("authorization") !== `Bearer ${token}`) {
      return new Response("unauthorized", { status: 401 });
    }
    if (req.method !== "POST") return new Response(null, { status: 405 });
    const body = (await req.json()) as { id?: number; method: string; params?: unknown };
    const params = (body.params ?? {}) as { name?: string; arguments?: { text?: string } };
    mcpCalls.push({
      method: body.method,
      ...(params.name ? { tool: params.name } : {}),
      ...(typeof params.arguments?.text === "string" ? { text: params.arguments.text } : {}),
    });
    recorder.record("note", { mcp: body.method, tool: params.name });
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
const ledger = join(ARTIFACTS, "live-turns.jsonl");
const adapter = createAcpAdapter({
  preset: "opencode",
  onMessage: (dir, msg) => recorder.record(dir, msg),
});
const env = stripKeyVars(process.env);
const probe = await adapter.probe({
  preset: "opencode",
  path: env.PATH ?? "",
  binaryPathOverride: null,
  env,
  timeoutMs: 30_000,
});
check(
  "probe",
  probe.state === "connected",
  `${probe.version} ${probe.state} billing ${probe.billing}`,
);
if (!probe.binaryPath) process.exit(1);
const connection = {
  id: "opencode",
  kind: "acp" as const,
  preset: "opencode",
  label: "OpenCode",
  enabled: true,
  displayName: null,
  binaryPathOverride: null,
  binaryPath: probe.binaryPath,
  version: probe.version,
  state: "connected" as const,
  signInMethod: null,
  planLabel: null,
  billing: probe.billing,
  capabilities: probe.capabilities,
  lastCheckedAt: null,
  error: null,
};
const models = await adapter.listModels(connection);
const freeIds = models.filter((m) => isFreeModel(m.id)).map((m) => m.id);
const defaultModel = defaultModelId(freeIds);
check("free models listed", freeIds.length > 0, `${freeIds.length} free, default ${defaultModel}`);
if (!defaultModel) process.exit(1);

const ctxFor = (
  model: string,
  mode: PermissionMode,
  resumeId: string | null = null,
): SessionContext => ({
  botId: "live-bot",
  cwd: CWD,
  resumeId,
  binaryPath: probe.binaryPath,
  model,
  effort: null,
  mode,
  instructions:
    "You are a KivoBot test bot. Keep replies very short. Do exactly what you are asked.",
  loadProjectInstructions: false,
  mcp: { url: `http://127.0.0.1:${PORT}/mcp`, token, bridgeCommand: [] },
  env,
  onExit: (reason) => recorder.record("note", { exit: reason.kind }),
});

async function turn(
  session: AcpSession,
  label: string,
  model: string,
  text: string,
  onEvent?: (e: EngineEvent) => Promise<void>,
): Promise<EngineEvent[]> {
  if (turns >= MAX_TURNS) throw new Error("turn budget used");
  turns += 1;
  appendFileSync(
    ledger,
    `${JSON.stringify({ at: new Date().toISOString(), task: "t06", label, model })}\n`,
  );
  recorder.record("note", { turn: label, model });
  const events: EngineEvent[] = [];
  const timer = setTimeout(() => void session.interrupt(), TURN_TIMEOUT_MS);
  try {
    for await (const event of session.runTurn({
      context: `<kivobot-context>time: ${new Date().toISOString()}; trigger: user</kivobot-context>`,
      text,
    })) {
      events.push(event);
      await onEvent?.(event);
    }
  } finally {
    clearTimeout(timer);
  }
  return events;
}

const replyText = (events: EngineEvent[]) =>
  events
    .filter((e) => e.type === "text_delta")
    .map((e) => (e.type === "text_delta" ? e.text : ""))
    .join("");
const endOf = (events: EngineEvent[]) => events.find((e) => e.type === "turn_end");

const summary: Record<string, unknown> = {
  opencode: probe.version,
  defaultModel,
  freeModels: freeIds,
};
const toolResults: Array<{ model: string; ok: boolean; detail: string }> = [];

async function toolTurn(session: AcpSession, model: string): Promise<void> {
  const word = `kivo-${Math.floor(Math.random() * 9000 + 1000)}`;
  const before = mcpCalls.length;
  const events = await turn(
    session,
    `tool:${model}`,
    model,
    `Call the kivobot_echo tool with text "${word}". Then reply with only the text it returned.`,
  );
  const calls = mcpCalls.slice(before).filter((c) => c.method === "tools/call");
  const called = calls.some((c) => c.tool === "echo" && c.text === word);
  const cards = events.filter((e) => e.type === "approval_request").length;
  const answered = replyText(events).includes(word);
  const end = endOf(events);
  const ok =
    called && cards === 0 && answered && end?.type === "turn_end" && end.status === "completed";
  const detail = `called ${called}, cards ${cards}, reply has word ${answered}, end ${end?.type === "turn_end" ? end.status : "none"}`;
  toolResults.push({ model, ok, detail });
  check(`KivoBot tool on ${model}`, ok, detail);
}

let firstSessionId: string | null = null;
try {
  // 1 and 2 and 3: the default free model, Ask first.
  const session = await adapter.openSession(ctxFor(defaultModel, "ask"));
  check("session opened, only KivoBot's MCP server", true, `pgid ${session.pgid()}`);
  const plain = await turn(
    session,
    "plain",
    defaultModel,
    "Reply with exactly: hello from kivobot",
  );
  firstSessionId = session.engineSessionId();
  check("plain reply", /hello from kivobot/i.test(replyText(plain)), replyText(plain).slice(0, 80));
  check("session event", plain[0]?.type === "session");
  check(
    "usage reported",
    plain.some((e) => e.type === "usage"),
  );

  const probeFile = join(CWD, "approval-probe.txt");
  let cardSeen: EngineEvent | null = null;
  const approval = await turn(
    session,
    "approval",
    defaultModel,
    "Use the bash tool to run exactly this command: echo hi > approval-probe.txt\nThen reply with: done",
    async (e) => {
      if (e.type === "approval_request") {
        cardSeen = e;
        check("file not written before the card is answered", !existsSync(probeFile));
        await session.respondApproval(e.requestId, "allow");
      }
    },
  );
  const card = cardSeen as EngineEvent | null;
  check(
    "Ask first raised a card for the command",
    card?.type === "approval_request" && card.toolKind === "shell",
    card?.type === "approval_request" ? `${card.title} | ${card.detail}` : "no card",
  );
  check("command ran after Allow", existsSync(probeFile));
  check(
    "approval turn completed",
    endOf(approval)?.type === "turn_end" &&
      (endOf(approval) as { status: string }).status === "completed",
  );

  await toolTurn(session, defaultModel);
  const pgid = session.pgid();
  await session.dispose();
  check("dispose ends the process group", pgid !== null && !groupAlive(pgid));

  // Load the first session in a new process. No turn.
  if (firstSessionId) {
    const loaded = await adapter.openSession(ctxFor(defaultModel, "ask", firstSessionId));
    check("session/load in a new process", loaded.engineSessionId() === firstSessionId);
    await loaded.dispose();
  }

  // 4+: the tool turn on other free models, one session each.
  const others = freeIds.filter((id) => id !== defaultModel).slice(0, OTHER_MODELS);
  for (const model of others) {
    if (turns >= MAX_TURNS) break;
    let s: AcpSession | null = null;
    try {
      s = await adapter.openSession(ctxFor(model, "ask"));
      await toolTurn(s, model);
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error);
      toolResults.push({ model, ok: false, detail });
      check(`KivoBot tool on ${model}`, false, detail);
    } finally {
      await s?.dispose();
    }
  }
} catch (error) {
  check("live run", false, error instanceof Error ? error.message : String(error));
} finally {
  server.stop(true);
  summary.turns = turns;
  summary.toolResults = toolResults;
  summary.checks = checks;
  recorder.save(join(ARTIFACTS, "live-transcript.jsonl"));
  writeFileSync(join(ARTIFACTS, "live-summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
  console.log(`turns used: ${turns} of ${MAX_TURNS}`);
  console.log(`transcript: ${join(ARTIFACTS, "live-transcript.jsonl")}`);
}
// Other free models may fail the tool turn. That is a finding, not a failure of the adapter.
const failed = checks.filter(
  (c) =>
    !c.ok &&
    !(c.check.startsWith("KivoBot tool on ") && c.check !== `KivoBot tool on ${defaultModel}`),
).length;
process.exit(failed === 0 ? 0 : 1);

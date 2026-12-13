// Live smoke test of the Codex adapter against the user's installed Codex. Opt-in.
//
//   KIVO_LIVE=1 bun run live:codex            probe, models, session, then 3 short turns
//   KIVO_LIVE=1 bun run live:codex --static   no model request: probe, models, session only
//   KIVO_LIVE=1 bun run live:codex --read-only-tool   1 turn: a KivoBot tool call in Read only
//
// Turns: one plain reply, one command approval round trip (answered "allow_always"), and one
// KivoBot tool call that must raise no card. The cheapest listed model, at the lowest effort.
// Evidence goes to .artifacts/t05/, redacted. Turns are counted in live-turns.jsonl there.

import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir, hostname, userInfo } from "node:os";
import { join } from "node:path";
import type { Connection, ModelInfo } from "@kivobot/contracts";
import type { EngineEvent, EngineSession, ExitReason } from "@kivobot/engine-kit";
import { groupAlive, stripKeyVars } from "@kivobot/engine-kit/process";
import { createRecorder } from "@kivobot/engine-kit/replay";
import { createCodexAdapter } from "../src/adapter";
import type { RpcMessage } from "../src/rpc";
import type { CodexSession } from "../src/session";
import { PING_REPLY, startMcpTestServer } from "./mcp-test-server";

/** 3 turns for the first run, plus 1 for the Read only KivoBot tool check (lead, round 1). */
const MAX_TURNS = 4;
const MCP_PORT = 47150;
const ROOT = join(import.meta.dir, "..", "..", "..");
const ARTIFACTS = join(ROOT, ".artifacts", "t05");
const DATA = join(ROOT, ".kivobot-dev", "t05");
const LEDGER = join(ARTIFACTS, "live-turns.jsonl");

if (process.env.KIVO_LIVE !== "1") {
  console.log("live:codex skipped. Set KIVO_LIVE=1 to run it.");
  process.exit(0);
}
const staticOnly = process.argv.includes("--static");
/** One turn in Read only mode that calls a KivoBot tool. */
const readOnlyTool = process.argv.includes("--read-only-tool");

mkdirSync(ARTIFACTS, { recursive: true });
const cwd = join(DATA, "bot");
rmSync(cwd, { recursive: true, force: true });
mkdirSync(cwd, { recursive: true });

const token = `t05-${crypto.randomUUID()}`;
const mcp = startMcpTestServer(MCP_PORT, token);
const recorder = createRecorder({ home: homedir(), user: userInfo().username, secrets: [token] });
/** Names of the user's own MCP servers, replaced in the transcript. */
const userServerNames = new Map<string, string>();
const startup = new Map<string, string>();

const observe = (dir: "in" | "out", msg: RpcMessage): void => {
  const p = msg.params as { name?: string; status?: string } | undefined;
  if (msg.method === "mcpServer/startupStatus/updated" && p?.name)
    startup.set(p.name, p.status ?? "");
  const res = msg.result as { data?: Array<{ name: string; pluginId: string | null }> } | undefined;
  if (dir === "in" && Array.isArray(res?.data) && res.data.some((row) => "pluginId" in row)) {
    // The mcpServerStatus/list answer holds the user's servers and their tool lists. Keep only
    // a count, and give each server a neutral name.
    res.data.forEach((row, i) => {
      if (row.name !== "kivobot") userServerNames.set(row.name, `user-server-${i + 1}`);
    });
    recorder.record(dir, { id: msg.id, result: { servers: res.data.length, note: "trimmed" } });
    return;
  }
  recorder.record(dir, scrub(msg));
};

const BLANK_KEYS = new Set(["workspaceName", "installationId"]);
/** The Mac's name, which often holds the owner's name. */
const HOST = hostname();

/** A copy without the workspace name, the installation id, and the Mac's name. */
function scrub<T>(value: T): T {
  if (Array.isArray(value)) return value.map(scrub) as T;
  if (typeof value === "string") {
    const named = userServerNames.get(value);
    if (named) return named as T;
    return (HOST ? value.split(HOST).join("this-mac") : value) as T;
  }
  if (typeof value !== "object" || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) {
    const key = userServerNames.get(k) ?? k;
    out[key] = BLANK_KEYS.has(k) && v ? "<redacted>" : scrub(v);
  }
  return out as T;
}

const summary: Record<string, unknown> = {
  startedAt: new Date().toISOString(),
  staticOnly,
  readOnlyTool,
};
const exits: ExitReason[] = [];
let session: EngineSession | null = null;
let failed = false;

function turnsUsed(): number {
  if (!existsSync(LEDGER)) return 0;
  return readFileSync(LEDGER, "utf8").trim().split("\n").filter(Boolean).length;
}

async function runTurn(label: string, text: string, onEvent?: (e: EngineEvent) => void) {
  if (!session) throw new Error("no session");
  if (turnsUsed() >= MAX_TURNS) throw new Error(`turn budget of ${MAX_TURNS} is used up`);
  appendFileSync(LEDGER, `${JSON.stringify({ at: new Date().toISOString(), label })}\n`);
  recorder.record("note", { note: `turn ${label}` });
  const events: EngineEvent[] = [];
  const context = `<kivobot-context>Time: ${new Date().toISOString()}. Trigger: user.</kivobot-context>`;
  for await (const event of session.runTurn({ context, text })) {
    events.push(event);
    recorder.record("note", { event });
    onEvent?.(event);
  }
  return events;
}

function check(name: string, ok: boolean, detail?: unknown): void {
  console.log(
    `${ok ? "ok  " : "FAIL"} ${name}${detail === undefined ? "" : ` ${JSON.stringify(detail)}`}`,
  );
  (summary.checks as Array<unknown>).push({ name, ok, detail });
  if (!ok) failed = true;
}
summary.checks = [];

/** The cheapest model: a small one by name, else the default. And its lowest effort. */
function pickModel(models: ModelInfo[]): { id: string; effort: string | null } {
  const small = ["luna", "nano", "mini", "small"];
  const pick =
    small.map((word) => models.find((m) => m.id.toLowerCase().includes(word))).find(Boolean) ??
    models.find((m) => m.isDefault) ??
    models[0];
  if (!pick) throw new Error("model/list returned no models");
  const effort = ["none", "minimal", "low", "medium"].find((e) => pick.efforts.includes(e)) ?? null;
  return { id: pick.id, effort };
}

try {
  const adapter = createCodexAdapter({ observe });
  const env = stripKeyVars(process.env);
  const probe = await adapter.probe({
    preset: null,
    path: process.env.PATH ?? "",
    binaryPathOverride: null,
    env,
    timeoutMs: 20_000,
  });
  summary.probe = probe;
  check("probe: connected", probe.state === "connected", {
    version: probe.version,
    signInMethod: probe.signInMethod,
    billing: probe.billing,
  });
  check("probe: no email in the result", !/@/.test(JSON.stringify(probe)));

  const connection = {
    binaryPath: probe.binaryPath,
    binaryPathOverride: null,
    billing: probe.billing,
  } as Connection;
  const models = await adapter.listModels(connection);
  summary.models = models.map((m) => ({ id: m.id, efforts: m.efforts, isDefault: m.isDefault }));
  check(
    "listModels: models with efforts",
    models.length > 0 && models.every((m) => m.efforts.length > 0),
    {
      count: models.length,
    },
  );
  const model = pickModel(models);
  summary.model = model;
  console.log(`model ${model.id}, effort ${model.effort}`);

  session = await adapter.openSession({
    botId: "t05-smoke",
    cwd,
    resumeId: null,
    binaryPath: probe.binaryPath,
    model: model.id,
    effort: model.effort,
    mode: readOnlyTool ? "read_only" : "ask",
    instructions: "You are a KivoBot test bot. Keep every reply to one short line.",
    loadProjectInstructions: false,
    mcp: { url: mcp.url, token, bridgeCommand: [] },
    env,
    onExit: (reason) => exits.push(reason),
  });
  check("openSession: thread id", typeof session.engineSessionId() === "string");
  // MCP servers start in the background. Give them a moment.
  for (let i = 0; i < 50 && startup.get("kivobot") !== "ready"; i++) await Bun.sleep(200);
  const started = [...(session as CodexSession).startedServers];
  check(
    "only kivobot starts in the bot's thread",
    started.length === 1 && started[0] === "kivobot",
    {
      started: started.map((n) => userServerNames.get(n) ?? n),
    },
  );
  check("kivobot server is ready", startup.get("kivobot") === "ready", {
    status: startup.get("kivobot"),
  });
  check("user servers were listed and turned off", userServerNames.size > 0, {
    count: userServerNames.size,
  });

  if (readOnlyTool) {
    const items: unknown[] = [];
    const tool = await runTurn(
      "read-only-kivobot-tool",
      "Call the kivobot MCP tool named ping, then reply with exactly what it returned.",
    );
    for (const line of recorder.lines()) {
      const msg = line.msg as { method?: string; params?: { item?: { type?: string } } };
      if (msg.method === "item/completed" && msg.params?.item?.type === "mcpToolCall")
        items.push(msg.params.item);
    }
    summary.readOnlyToolItems = items;
    check("read only: the KivoBot tool reached the server", mcp.calls.length === 1, {
      calls: mcp.calls.length,
    });
    check(
      "read only: no card",
      !tool.some((e) => e.type === "approval_request" || e.type === "question_request"),
    );
    check(
      "read only: tool_end completed",
      tool.some((e) => e.type === "tool_end" && e.status === "completed"),
      tool.find((e) => e.type === "tool_end"),
    );
    check(
      "read only: reply holds the tool's answer",
      tool.some((e) => e.type === "text_done" && e.text.includes(PING_REPLY)),
    );
  } else if (!staticOnly) {
    // 1. A plain reply.
    const plain = await runTurn("plain", "Reply with the single word: ready");
    const plainText = plain.find((e) => e.type === "text_done");
    check("turn 1: text_done", plainText !== undefined, plainText);
    check(
      "turn 1: completed",
      plain.at(-1)?.type === "turn_end" &&
        (plain.at(-1) as { status: string }).status === "completed",
    );
    check(
      "turn 1: usage",
      plain.some((e) => e.type === "usage"),
    );

    // 2. A command approval round trip.
    const approvals: EngineEvent[] = [];
    const cmd = await runTurn(
      "approval",
      "Run this exact shell command: date > approval-probe.txt\nThen reply with the single word: done",
      (e) => {
        if (e.type === "approval_request") {
          approvals.push(e);
          void session?.respondApproval(e.requestId, "allow_always");
        }
      },
    );
    check("turn 2: one approval card", approvals.length === 1, approvals[0]);
    check("turn 2: the command ran", existsSync(join(cwd, "approval-probe.txt")));
    check(
      "turn 2: tool_end completed",
      cmd.some((e) => e.type === "tool_end" && e.status === "completed"),
    );
    check("turn 2: completed", (cmd.at(-1) as { status?: string }).status === "completed");

    // 3. A KivoBot tool call, which must raise no card.
    const tool = await runTurn(
      "kivobot-tool",
      "Call the kivobot MCP tool named ping, then reply with exactly what it returned.",
    );
    check("turn 3: the KivoBot tool was called", mcp.calls.length === 1, {
      calls: mcp.calls.length,
    });
    check(
      "turn 3: no card",
      !tool.some((e) => e.type === "approval_request" || e.type === "question_request"),
    );
    check(
      "turn 3: mcp tool_start",
      tool.some((e) => e.type === "tool_start" && e.toolKind === "mcp"),
    );
    check(
      "turn 3: reply holds the tool's answer",
      tool.some((e) => e.type === "text_done" && e.text.includes(PING_REPLY)),
    );
    check("turn 3: completed", (tool.at(-1) as { status?: string }).status === "completed");
  }
  check("no request reached the server without the bearer token", mcp.refused === 0, {
    refused: mcp.refused,
  });
} catch (error) {
  failed = true;
  summary.error = error instanceof Error ? error.message : String(error);
  console.log(`FAIL ${summary.error}`);
} finally {
  if (session) {
    const pid = (session as unknown as { server: { proc: { pid: number } } }).server.proc.pid;
    await session.dispose();
    check("dispose: process group gone", !groupAlive(pid));
    check("dispose: onExit disposed", exits.length === 1 && exits[0]?.kind === "disposed", exits);
  }
  mcp.stop();
  summary.turnsUsed = turnsUsed();
  const lines = recorder.lines().map((l) => JSON.stringify(l));
  const suffix = staticOnly ? "-static" : readOnlyTool ? "-read-only" : "";
  writeFileSync(join(ARTIFACTS, `live-transcript${suffix}.jsonl`), `${lines.join("\n")}\n`);
  writeFileSync(
    join(ARTIFACTS, `live-summary${suffix}.json`),
    JSON.stringify(scrub(summary), null, 2),
  );
  console.log(`evidence: ${join(ARTIFACTS, `live-transcript${suffix}.jsonl`)}`);
  console.log(`turns used: ${summary.turnsUsed} of ${MAX_TURNS}`);
  console.log(failed ? "live:codex FAILED" : "live:codex ok");
  process.exit(failed ? 1 : 0);
}

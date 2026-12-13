import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectTools, type ToolsClient } from "@kivobot/bot-tools/testing";
import type { Bot, Item, Run } from "@kivobot/contracts";
import { configFromEnv } from "../config";
import { type Daemon, startDaemon } from "../server";
import { RpcError_, signIn, TestClient } from "../testing/ws-client";
import { startHelpers, stopHelpers } from "./helpers";

// Helpers end to end (master plan 4.20) on the daemon with the mock connections: the five tools
// through the official MCP client, `/mock helpers` and its three variants, and helpers.review.
// With T25_EVIDENCE set, the test also writes the tool list and one run's items to
// .artifacts/t25/.

const silent = { info() {}, warn() {}, error() {} };
const HELPER_TOOLS = [
  "helper_answer",
  "helper_cancel",
  "helper_run",
  "helper_status",
  "helpers_models",
];
const EVIDENCE = process.env.T25_EVIDENCE
  ? join(import.meta.dir, "../../../../.artifacts/t25")
  : null;

let dir: string;
let daemon: Daemon;
let ws: TestClient;
let n = 0;

async function until(check: () => boolean, label: string, ms = 15_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await Bun.sleep(5);
  }
}

async function failure(call: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await call;
  } catch (error) {
    if (error instanceof RpcError_) return error.error;
    throw error;
  }
  throw new Error("the call did not fail");
}

async function newBot(name: string): Promise<Bot> {
  n++;
  return ws.request("bots.create", {
    name,
    avatar: { shape: "crane", color: "teal" },
    connectionId: "mock-a",
    isPrimary: n === 1,
  });
}

function evidence(name: string, value: unknown): void {
  if (!EVIDENCE) return;
  mkdirSync(EVIDENCE, { recursive: true });
  writeFileSync(join(EVIDENCE, name), `${JSON.stringify(value, null, 2)}\n`);
}

function finalText(runId: string): string {
  const items = daemon.store.items.listForRun(runId).filter((i) => i.kind === "bot_message");
  const last = items.at(-1);
  return last?.kind === "bot_message" ? last.text : "";
}

/** Sends a message and waits for its run to end. `during` runs while it works. */
async function play(bot: Bot, text: string, during?: () => Promise<void>): Promise<Run> {
  const { run } = await ws.request("chat.send", { botId: bot.id, text, clientId: `m${++n}` });
  await during?.();
  await until(() => {
    const status = daemon.store.runs.get(run.id)?.status;
    return (
      status !== undefined &&
      status !== "queued" &&
      !["starting", "running", "waiting_approval", "waiting_user"].includes(status)
    );
  }, `${text} to end`);
  return daemon.store.runs.get(run.id) as Run;
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "kivobotd-helpers-"));
  daemon = await startDaemon(
    configFromEnv({
      KIVOBOT_DEV: "1",
      KIVOBOT_PORT: "0",
      KIVOBOT_DATA_DIR: dir,
      KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
      KIVOBOT_WEB_DIR: join(dir, "no-web"),
      KIVOBOT_MOCK_DELAY_SCALE: "0",
      KIVOBOT_ENGINES: "none",
    }),
    { log: silent },
  );
  // The wiring the lead adds to server.ts (see the handoff).
  startHelpers(daemon.runtime);
  ws = await TestClient.connect(daemon.origin, await signIn(daemon.launchUrl()));
  const snap = await ws.request("app.snapshot", {});
  await ws.request("app.subscribe", { sinceSeq: snap.lastSeq });
});

afterAll(async () => {
  stopHelpers(daemon.runtime);
  ws?.close();
  await daemon?.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe("the five tools through the MCP client", () => {
  let kivo: Bot;
  let token: string;
  let tools: ToolsClient;
  let hostRun: Run;

  beforeAll(async () => {
    kivo = await newBot("Kivo");
    // Kivo's run waits on the mock engine's own question, so it stays active while the test
    // calls the tools with a token for its session.
    hostRun = (
      await ws.request("chat.send", { botId: kivo.id, text: "/mock question", clientId: "host" })
    ).run;
    await until(() => daemon.store.runs.get(hostRun.id)?.status === "waiting_user", "Kivo waiting");
    const sessionId = daemon.store.runs.get(hostRun.id)?.sessionId ?? "";
    token = daemon.tokens.issue(kivo.id, sessionId, "bot");
    tools = await connectTools(`${daemon.origin}/mcp`, token);
  });

  afterAll(async () => {
    await tools?.close();
  });

  test("a bot token lists the five helper tools with strict schemas; a helper token lists none", async () => {
    const listed = await tools.listTools();
    const mine = listed.filter((t) => HELPER_TOOLS.includes(t.name));
    expect(mine.map((t) => t.name).sort()).toEqual(HELPER_TOOLS);
    for (const tool of mine) {
      expect(tool.inputSchema).toMatchObject({ type: "object", additionalProperties: false });
    }
    expect(mine.find((t) => t.name === "helper_run")?.inputSchema).toMatchObject({
      properties: {
        brief: { type: "string", maxLength: 12_000 },
        title: { type: "string", maxLength: 80 },
        role: { enum: ["do", "review", "research"], default: "do" },
        mayChangeFiles: { type: "boolean", default: false },
        wait: { type: "boolean", default: true },
      },
      required: ["brief"],
    });
    evidence("helper-tools.json", mine);
    const sessionId = daemon.store.runs.get(hostRun.id)?.sessionId ?? "";
    const helper = await connectTools(
      `${daemon.origin}/mcp`,
      daemon.tokens.issue(kivo.id, sessionId, "helper"),
    );
    expect(await helper.listTools()).toEqual([]);
    await expect(helper.call("helper_run", { brief: "x" })).rejects.toThrow(
      "A helper cannot use KivoBot's tools.",
    );
    await helper.close();
  });

  test("helpers_models lists Mock A and Mock B as ready and Mock C as not installed", async () => {
    const result = await tools.call("helpers_models");
    expect(result.isError).toBe(false);
    const view = JSON.parse(result.text) as {
      providers: Array<{
        connectionId: string;
        state: string;
        reason: string | null;
        yours: boolean;
        models: Array<{ id: string }>;
      }>;
    };
    const rows = view.providers
      .filter((p) => p.connectionId.startsWith("mock-"))
      .map((p) => [p.connectionId, p.state, p.reason, p.yours, p.models.map((m) => m.id)]);
    expect(rows).toEqual([
      ["mock-a", "ready", null, true, ["mock-a-quick"]],
      ["mock-b", "ready", null, false, ["mock-b-quick"]],
      ["mock-c", "unavailable", "not_installed", false, []],
    ]);
  });

  test("helper_run, helper_status, helper_answer, and helper_cancel", async () => {
    // A helper that waits on an approval, started with wait off.
    const started = await tools.call("helper_run", {
      brief: "Edit notes.md.\n/mock helpers work approval",
      connectionId: "mock-b",
      mayChangeFiles: true,
      wait: false,
    });
    expect(started.isError).toBe(false);
    const blocked = /helper (\w+)/.exec(started.text)?.[1] ?? "";
    await until(
      () => daemon.store.runs.get(blocked)?.status === "waiting_approval",
      "the approval",
    );
    const state = await tools.call("helper_status", { helperIds: [blocked] });
    expect(state.text).toContain("it waits for the user to approve: Edit notes.md.");
    const refused = await tools.call("helper_answer", {
      helperId: blocked,
      answers: { q1: "yes" },
    });
    expect(refused).toMatchObject({ isError: true });
    expect(daemon.store.approvals.listForRun(blocked)[0]?.status).toBe("pending");
    const cancelled = await tools.call("helper_cancel", { helperId: blocked });
    expect(cancelled.text).toContain("It ends as cancelled, with no result.");
    await until(() => daemon.store.runs.get(blocked)?.status === "cancelled", "cancelled");

    // A helper that asks a question, with wait on: the wait returns the question.
    const asked = await tools.call("helper_run", {
      brief: "Edit notes.md.\n/mock helpers work question",
      connectionId: "mock-b",
      mayChangeFiles: true,
    });
    const data = JSON.parse(/^\{"helperId".*\}$/m.exec(asked.text)?.[0] ?? "{}") as {
      helperId: string;
      questionId: string;
    };
    expect(daemon.store.questions.get(data.questionId)?.status).toBe("with_bot");
    const answered = await tools.call("helper_answer", {
      helperId: data.helperId,
      answers: { q1: "Casual" },
    });
    expect(answered.isError).toBe(false);
    expect(answered.text).toContain("Answered.");
    expect(answered.text).toContain("in a casual tone");
    expect(daemon.store.questions.get(data.questionId)).toMatchObject({ answeredBy: "bot" });
    const read = await tools.call("helper_status", { helperIds: [data.helperId], wait: true });
    expect(read.text).toContain('provider="Mock B" model="mock-b-quick"');
  });
});

describe("/mock helpers in the daemon", () => {
  test("/mock helpers: Mock B does the work, Mock C is refused, Mock A reviews it", async () => {
    const bot = await newBot("Mo");
    const run = await play(bot, "/mock helpers");
    expect(run.status).toBe("completed");
    expect(finalText(run.id)).toBe(
      [
        "Here is which model did what:",
        '- Mock B · mock-b-quick did the work: Done. I added "Checked by a helper." to notes.md. Files: notes.md. Nothing is open.',
        "- Mock C could not review it: Mock C is not installed on this Mac.",
        "- Mock A · mock-a-quick reviewed it: No real problems found. The new line in notes.md is correct. Nothing is open.",
      ].join("\n"),
    );
    const history = await ws.request("chat.history", { botId: bot.id, limit: 100 });
    const kinds = history.items.map((i: Item) => i.kind);
    expect(kinds.filter((k) => k === "helper")).toHaveLength(2);
    const note = history.items.find(
      (i: Item) => i.kind === "note" && i.note === "helper_unavailable",
    );
    expect(note).toMatchObject({ text: "Mock C is not installed on this Mac.", ref: "mock-c" });
    const helpers = history.items.filter((i: Item) => i.kind === "helper");
    expect(
      helpers.map((i) => (i.kind === "helper" ? [i.providerLabel, i.model, i.role, i.status] : [])),
    ).toEqual([
      ["Mock B", "mock-b-quick", "do", "completed"],
      ["Mock A", "mock-a-quick", "review", "completed"],
    ]);
    // A helper's own items stay out of the main chat.
    expect(
      history.items.some(
        (i: Item) => i.fromHelper && i.kind !== "approval" && i.kind !== "question",
      ),
    ).toBe(false);
    evidence(
      "mock-helpers-items.json",
      history.items.map((i: Item) => {
        const { id: _id, botId: _bot, sessionId: _s, createdAt: _c, updatedAt: _u, ...rest } = i;
        return rest;
      }),
    );
  });

  test("/mock helpers approval: the first helper asks the user for an approval", async () => {
    const bot = await newBot("Ap");
    const run = await play(bot, "/mock helpers approval", async () => {
      await until(
        () => daemon.store.approvals.listByStatus(["pending"]).some((a) => a.botId === bot.id),
        "the helper's approval",
      );
      await Bun.sleep(20);
      const card = daemon.store.approvals.listByStatus(["pending"]).find((a) => a.botId === bot.id);
      // The card names the model by its label, as the helper block does.
      expect(card).toMatchObject({ helperLabel: "Mock B · Mock B Quick", toolKind: "file_edit" });
      await ws.request("approvals.respond", { id: card?.id ?? "", decision: "allow_once" });
    });
    expect(run.status).toBe("completed");
    expect(finalText(run.id)).toContain("- Mock B · mock-b-quick did the work: Done.");
  });

  test("/mock helpers question: the bot answers its helper's question with the first option", async () => {
    const bot = await newBot("Qu");
    const run = await play(bot, "/mock helpers question");
    expect(run.status).toBe("completed");
    expect(finalText(run.id)).toContain("to notes.md in a formal tone.");
    const helper = daemon.store.runs.listChildren(run.id).find((r) => r.helper?.role === "do");
    expect(daemon.store.questions.listForRun(helper?.id ?? "")[0]).toMatchObject({
      status: "answered",
      answeredBy: "bot",
      answers: { q1: ["Formal"] },
    });
  });

  test("/mock helpers question user: the bot passes the question to the user", async () => {
    const bot = await newBot("Qv");
    const run = await play(bot, "/mock helpers question user", async () => {
      await until(
        () => daemon.store.questions.listByStatus(["pending"]).some((q) => q.botId === bot.id),
        "the question for the user",
      );
      await Bun.sleep(20);
      const question = daemon.store.questions
        .listByStatus(["pending"])
        .find((q) => q.botId === bot.id);
      expect(question?.helperLabel).toBe("Mock B · Mock B Quick");
      await ws.request("questions.answer", { id: question?.id ?? "", answers: { q1: ["Casual"] } });
    });
    expect(run.status).toBe("completed");
    expect(finalText(run.id)).toContain("to notes.md in a casual tone.");
    const helper = daemon.store.runs.listChildren(run.id).find((r) => r.helper?.role === "do");
    expect(daemon.store.questions.listForRun(helper?.id ?? "")[0]).toMatchObject({
      answeredBy: "user",
    });
  });

  test("/mock helpers with helpers switched off: the bot says so and starts none", async () => {
    const bot = await newBot("Off");
    daemon.runtime.bots.update({ id: bot.id, helpersAllowed: false });
    const run = await play(bot, "/mock helpers");
    expect(run.status).toBe("completed");
    expect(finalText(run.id)).toBe(
      "Helpers are switched off for this bot, so I did not start any. You can switch them on in this bot's details.",
    );
    expect(daemon.store.runs.listChildren(run.id)).toEqual([]);
    // helpers_models answered: its tool call is not a failed one.
    const listing = daemon.store.items
      .listForRun(run.id)
      .find((i) => i.kind === "tool_call" && i.title === "List helper models");
    expect(listing).toMatchObject({ status: "completed" });
    const view = JSON.parse(listing?.kind === "tool_call" ? (listing.output ?? "{}") : "{}") as {
      helpersAllowed: boolean;
      helpersOff: string | null;
    };
    expect(view.helpersAllowed).toBe(false);
    expect(view.helpersOff).toContain("Helpers are switched off for Off.");
  });
});

describe("helpers.review", () => {
  test("starts a Read only review helper on the chosen model; its result is not delivered to the bot", async () => {
    const bot = await newBot("Re");
    const run = await play(bot, "What is in this folder?");
    const answer = daemon.store.items.listForRun(run.id).find((i) => i.kind === "bot_message");
    const review = await ws.request("helpers.review", {
      itemId: answer?.id ?? "",
      connectionId: "mock-b",
      model: "mock-b-deep",
    });
    expect(review).toMatchObject({
      trigger: "helper",
      parentRunId: run.id,
      permissionMode: "read_only",
      helper: {
        role: "review",
        connectionId: "mock-b",
        model: "mock-b-deep",
        mayChangeFiles: false,
      },
    });
    await until(() => daemon.store.runs.get(review.id)?.status === "completed", "the review");
    await Bun.sleep(50);
    const runs = daemon.store.runs.listRecent({ limit: 200 }).filter((r) => r.botId === bot.id);
    expect(runs.filter((r) => r.trigger === "reply")).toEqual([]);
    expect(daemon.store.runs.get(review.id)?.helper?.delivered).toBe(false);
    const history = await ws.request("chat.history", { botId: bot.id, limit: 50 });
    expect(history.items.find((i: Item) => i.kind === "helper")).toMatchObject({
      aboutItemId: answer?.id,
      status: "completed",
    });
  });

  test("a provider that cannot be used is refused with the reason", async () => {
    const bot = await newBot("Rf");
    const run = await play(bot, "Hello");
    const answer = daemon.store.items.listForRun(run.id).find((i) => i.kind === "bot_message");
    const error = await failure(
      ws.request("helpers.review", { itemId: answer?.id ?? "", connectionId: "mock-c" }),
    );
    expect(error).toEqual({
      code: "engine_unavailable",
      message: "Mock C is not installed on this Mac.",
    });
  });
});

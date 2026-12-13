import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectTools, type ToolsClient } from "@kivobot/bot-tools/testing";
import type { AppEvent, Bot, Run } from "@kivobot/contracts";
import { configFromEnv } from "./config";
import { type Daemon, startDaemon } from "./server";
import { signIn, TestClient } from "./testing/ws-client";

// The /mcp route end to end (master plan 4.7): the daemon with the mock engine, and an MCP
// client from the official SDK, the way an engine reaches KivoBot's tools.

/** Only the MCP route's refusals are kept, with their level. */
const refusals: Array<{ level: "info" | "warn"; reason: unknown }> = [];
const silent = {
  info(event: string, fields?: Record<string, unknown>) {
    if (event === "mcp.refused") refusals.push({ level: "info", reason: fields?.reason });
  },
  warn(event: string, fields?: Record<string, unknown>) {
    if (event === "mcp.refused") refusals.push({ level: "warn", reason: fields?.reason });
  },
  error() {},
};
const TOOL_NAMES = [
  "apps_find_tools",
  "apps_list",
  "apps_request_connect",
  "apps_use",
  "ask_user",
  "browser_back",
  "browser_click",
  "browser_close",
  "browser_open",
  "browser_press",
  "browser_screenshot",
  "browser_snapshot",
  "browser_type",
  "chat_read",
  "helper_answer",
  "helper_cancel",
  "helper_run",
  "helper_status",
  "helpers_models",
  "memory_read",
  "memory_write",
  "notify_user",
  "page_share",
  "progress_update",
  "routine_create",
  "routine_delete",
  "routine_list",
  "routine_run_now",
  "routine_update",
  "skill_read",
  "team_ask",
  "team_create_bot",
  "team_list",
  "web_fetch",
  "web_search",
];

let dir: string;
let daemon: Daemon;
let ws: TestClient;
let kivo: Bot;
let scout: Bot;
let hostRun: Run;
let token: string;
let tools: ToolsClient;

function mcpUrl(): string {
  return `${daemon.origin}/mcp`;
}

async function until(check: () => boolean, label: string, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await Bun.sleep(10);
  }
}

function events<T extends AppEvent["type"]>(type: T): Array<Extract<AppEvent, { type: T }>> {
  return ws.events
    .map((f) => f.e)
    .filter((e): e is Extract<AppEvent, { type: T }> => e.type === type);
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "kivobotd-mcp-"));
  const config = configFromEnv({
    KIVOBOT_DEV: "1",
    KIVOBOT_PORT: "0",
    KIVOBOT_DATA_DIR: dir,
    KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
    KIVOBOT_WEB_DIR: join(dir, "no-web"),
    KIVOBOT_MOCK_DELAY_SCALE: "0.02",
  });
  daemon = await startDaemon(config, { log: silent });
  ws = await TestClient.connect(daemon.origin, await signIn(daemon.launchUrl()));
  const snap = await ws.request("app.snapshot", {});
  await ws.request("app.subscribe", { sinceSeq: snap.lastSeq });
  const avatar = { shape: "crane", color: "teal" } as const;
  kivo = await ws.request("bots.create", {
    name: "Kivo",
    avatar,
    connectionId: "mock-a",
    isPrimary: true,
  });
  scout = await ws.request("bots.create", {
    name: "Scout",
    avatar: { shape: "fox", color: "amber" },
    connectionId: "mock-b",
  });
  await ws.request("bots.update", { id: scout.id, job: "Finds sources" });

  // Kivo's run waits on the mock engine's own question, so it stays active while the test
  // calls tools with a token for its session.
  hostRun = (
    await ws.request("chat.send", { botId: kivo.id, text: "/mock question", clientId: "q1" })
  ).run;
  await until(() => daemon.store.runs.get(hostRun.id)?.status === "waiting_user", "Kivo waiting");
  const sessionId = daemon.store.runs.get(hostRun.id)?.sessionId ?? "";
  token = daemon.tokens.issue(kivo.id, sessionId, "bot");
  tools = await connectTools(mcpUrl(), token);
});

afterAll(async () => {
  await tools?.close();
  ws?.close();
  await daemon?.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe("/mcp access", () => {
  test("a request without a token, or with an unknown one, is refused", async () => {
    const init = {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "x", version: "1" },
      },
    };
    const post = (headers: Record<string, string>) =>
      fetch(mcpUrl(), {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: "application/json, text/event-stream",
          ...headers,
        },
        body: JSON.stringify(init),
      });
    expect((await post({})).status).toBe(401);
    expect((await post({ authorization: "Bearer not-a-token" })).status).toBe(401);
    expect(
      (await post({ authorization: `Bearer ${token}`, origin: "https://evil.example" })).status,
    ).toBe(403);
    await expect(connectTools(mcpUrl(), "not-a-token")).rejects.toThrow();
  });

  test("a revoked token is refused, and its open session stops working", async () => {
    const sessionId = daemon.store.runs.get(hostRun.id)?.sessionId ?? "";
    const spare = daemon.tokens.issue(kivo.id, sessionId, "bot");
    const client = await connectTools(mcpUrl(), spare);
    expect((await client.listTools()).length).toBe(TOOL_NAMES.length);
    daemon.mcp.revoke(spare);
    refusals.length = 0;
    await expect(client.listTools()).rejects.toThrow();
    await expect(connectTools(mcpUrl(), spare)).rejects.toThrow();
    await client.close();
    // A token that ended a moment ago is refused quietly: a closing engine sends one more.
    expect(refusals.length).toBeGreaterThan(0);
    expect(refusals.every((r) => r.level === "info" && r.reason === "ended_token")).toBe(true);
    refusals.length = 0;
    await expect(connectTools(mcpUrl(), "never-issued")).rejects.toThrow();
    expect(refusals).toContainEqual({ level: "warn", reason: "unknown_token" });
  });

  test("a helper token lists no tools, and a call made with it is refused", async () => {
    const sessionId = daemon.store.runs.get(hostRun.id)?.sessionId ?? "";
    const helper = await connectTools(mcpUrl(), daemon.tokens.issue(kivo.id, sessionId, "helper"));
    expect(await helper.listTools()).toEqual([]);
    await expect(helper.call("team_list")).rejects.toThrow("A helper cannot use KivoBot's tools.");
    await expect(helper.call("memory_read", { file: "bot" })).rejects.toThrow();
    await helper.close();
  });
});

describe("every tool, end to end", () => {
  test("tools/list shows the seventeen tools with strict input schemas", async () => {
    const listed = await tools.listTools();
    expect(listed.map((t) => t.name).sort()).toEqual(TOOL_NAMES);
    for (const tool of listed) {
      expect(tool.description?.length ?? 0).toBeGreaterThan(60);
      expect(tool.inputSchema).toMatchObject({ type: "object", additionalProperties: false });
    }
    const ask = listed.find((t) => t.name === "team_ask");
    expect(ask?.inputSchema).toMatchObject({
      properties: {
        bot: { type: "string" },
        message: { type: "string" },
        wait: { type: "boolean" },
      },
      required: ["bot", "message"],
    });
  });

  test("an input that does not fit the schema is refused with the reason", async () => {
    const result = await tools.call("memory_read", { file: "other", extra: 1 });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("The input for memory_read is not valid.");
  });

  test("team_list", async () => {
    const result = await tools.call("team_list");
    expect(result.isError).toBe(false);
    // One teammate per line as JSON, then a line on the page (T52b).
    const [first, note] = result.text.split("\n");
    expect(JSON.parse(first ?? "")).toEqual({
      name: "Scout",
      job: "Finds sources",
      state: "idle",
      activity: null,
      isPrimary: false,
    });
    expect(note).toBe("Showing teammates 1 to 1 of 1.");
  });

  test("team_ask returns Scout's reply, and both chats get a note", async () => {
    const result = await tools.call("team_ask", { bot: "Scout", message: "hello there" });
    expect(result.isError).toBe(false);
    expect(result.text).toContain("This is Mock B");
    expect(result.text).toContain('You wrote: "hello there"');
    const log = await ws.request("team.log", { botId: kivo.id });
    expect(log.exchanges[0]).toMatchObject({
      fromBotId: kivo.id,
      toBotId: scout.id,
      text: "hello there",
      status: "answered",
      repliedLate: false,
    });
    const noteKinds = events("item.added")
      .map((e) => e.item)
      .filter((i) => i.kind === "note")
      .map((i) => [i.botId, i.kind === "note" ? i.note : ""]);
    expect(noteKinds).toContainEqual([kivo.id, "peer_request_out"]);
    expect(noteKinds).toContainEqual([scout.id, "peer_request_in"]);
    expect(noteKinds).toContainEqual([kivo.id, "peer_reply"]);
  });

  test("memory_write and memory_read, the size limit, and memory.get", async () => {
    const written = await tools.call("memory_write", {
      file: "bot",
      mode: "append",
      content: "- Likes short answers",
    });
    expect(written).toMatchObject({ isError: false });
    const read = await tools.call("memory_read", { file: "bot" });
    expect(read.text).toContain("# Work log");
    expect(read.text).toContain("- Likes short answers");
    expect(events("memory.updated").at(-1)).toEqual({
      type: "memory.updated",
      scope: "bot",
      botId: kivo.id,
    });

    const tooBig = await tools.call("memory_write", {
      file: "bot",
      mode: "replace",
      content: "x".repeat(40_000),
    });
    expect(tooBig.isError).toBe(true);
    expect(tooBig.text).toContain("The limit is 32,768");
    const viaRpc = await ws.request("memory.get", { scope: "bot", botId: kivo.id });
    expect(viaRpc.content).toContain("- Likes short answers");
    expect(viaRpc.path.endsWith(`/bots/${kivo.id}/MEMORY.md`)).toBe(true);

    await tools.call("memory_write", { file: "user", mode: "append", content: "Prefers tea" });
    expect((await ws.request("memory.get", { scope: "user" })).content).toContain("Prefers tea");
    const set = await ws.request("memory.set", { scope: "user", content: "# About the user\n" });
    expect(set.updatedAt).toBeString();
  });

  test("notify_user sends a notice, then is rate limited", async () => {
    expect(await tools.call("notify_user", { title: "Done", text: "All set." })).toEqual({
      text: "Sent.",
      isError: false,
    });
    await until(() => events("notice").length > 0, "a notice");
    expect(events("notice").at(-1)?.text).toBe("Kivo: Done. All set.");
    expect((await tools.call("notify_user", { title: "Again", text: "x" })).isError).toBe(true);
  });

  test(
    "ask_user holds the call past Bun's idle timeout and returns the answer",
    async () => {
      const asked = tools.call("ask_user", {
        questions: [{ question: "Which day?", options: ["Mon", "Tue"] }],
      });
      await until(
        () =>
          daemon.store.questions
            .listByStatus(["pending"])
            .some((q) => q.runId === hostRun.id && q.questions[0]?.text === "Which day?"),
        "the ask_user card",
      );
      const card = daemon.store.questions
        .listByStatus(["pending"])
        .find((q) => q.questions[0]?.text === "Which day?");
      // Longer than Bun's default idle timeout of 10 seconds.
      await Bun.sleep(11_000);
      await ws.request("questions.answer", { id: card?.id ?? "", answers: { q1: ["Tue"] } });
      expect(await asked).toEqual({ text: "Question: Which day?\nAnswer: Tue", isError: false });
    },
    { timeout: 30_000 },
  );

  test("team_create_bot raises a card, and an Allow creates the bot", async () => {
    const before = (await ws.request("app.snapshot", {})).bots.length;
    const created = tools.call("team_create_bot", { name: "Writer", job: "Writes first drafts" });
    await until(
      () => daemon.store.approvals.listByStatus(["pending"]).some((a) => a.runId === hostRun.id),
      "the create card",
    );
    expect((await ws.request("app.snapshot", {})).bots.length).toBe(before);
    const card = daemon.store.approvals
      .listByStatus(["pending"])
      .find((a) => a.runId === hostRun.id);
    expect(card).toMatchObject({ title: "Create a new bot called Writer", canAlwaysAllow: false });
    await ws.request("approvals.respond", { id: card?.id ?? "", decision: "allow_once" });
    const result = await created;
    expect(result.text).toStartWith("Created Writer.");
    const bots = (await ws.request("app.snapshot", {})).bots;
    expect(bots.find((b) => b.name === "Writer")).toMatchObject({ job: "Writes first drafts" });
    const memory = await ws.request("memory.get", {
      scope: "bot",
      botId: bots.find((b) => b.name === "Writer")?.id ?? "",
    });
    expect(memory.content).toContain("Writes first drafts");
  });

  test("a call between turns has no run, so a waiting tool says so", async () => {
    const card = daemon.store.questions
      .listByStatus(["pending"])
      .find((q) => q.runId === hostRun.id);
    await ws.request("questions.answer", {
      id: card?.id ?? "",
      answers: { color: ["Teal"], sizes: ["Small"] },
    });
    await until(() => daemon.store.runs.get(hostRun.id)?.status === "completed", "Kivo done");
    const result = await tools.call("ask_user", { questions: [{ question: "Still there?" }] });
    expect(result.isError).toBe(true);
    expect(result.text).toContain("No run of yours is active");
    // team_list needs no run.
    expect((await tools.call("team_list")).isError).toBe(false);
  });
});

describe("the mock engine's peer scenario", () => {
  test("Kivo asks Scout through team_ask with the real schema", async () => {
    const sent = await ws.request("chat.send", {
      botId: kivo.id,
      text: "/mock peer Scout what is new?",
      clientId: "peer1",
    });
    await until(
      () => daemon.store.runs.get(sent.run.id)?.status === "completed",
      "the peer run",
      15_000,
    );
    const items = (await ws.request("chat.history", { botId: kivo.id, limit: 200 })).items;
    const last = items.filter((i) => i.kind === "bot_message").at(-1);
    expect(last?.kind === "bot_message" ? last.text : "").toStartWith(
      "Scout says: Hello. This is Mock B",
    );
  });
});

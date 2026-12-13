import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectTools, type ToolsClient } from "@kivobot/bot-tools/testing";
import type { Bot, Run } from "@kivobot/contracts";
import { FakeDriver } from "@kivobot/screen/testing";
import { configFromEnv } from "./config";
import { type Daemon, startDaemon } from "./server";
import { signIn, TestClient } from "./testing/ws-client";

// The browser per bot end to end (M2, T42): the daemon with the mock engine, a fake browser,
// and an MCP client, the way an engine reaches the browser tools. The real Chromium is in
// packages/screen/src/chromium.live.test.ts and tests/e2e/t42-browser.e2e.ts.

const silent = { info() {}, warn() {}, error() {} };

const driver = new FakeDriver({
  "https://example.com/": {
    title: "Example",
    fields: { e1: { password: true, label: "Password", token: "pw-1" } },
  },
});

let dir: string;
let daemon: Daemon;
let ws: TestClient;
let kivo: Bot;
let hostRun: Run;
let tools: ToolsClient;

async function until(check: () => boolean, label: string, ms = 10_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await Bun.sleep(10);
  }
}

function pendingCard() {
  return daemon.store.approvals.listByStatus(["pending"]).find((a) => a.runId === hostRun.id);
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "kivobotd-screen-"));
  const config = configFromEnv({
    KIVOBOT_DEV: "1",
    KIVOBOT_PORT: "0",
    KIVOBOT_DATA_DIR: dir,
    KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
    KIVOBOT_WEB_DIR: join(dir, "no-web"),
    KIVOBOT_MOCK_DELAY_SCALE: "0.02",
  });
  daemon = await startDaemon(config, {
    log: silent,
    screen: { driver, resolve: async () => ({ kind: "public", addresses: ["127.0.0.1"] }) },
  });
  ws = await TestClient.connect(daemon.origin, await signIn(daemon.launchUrl()));
  const snap = await ws.request("app.snapshot", {});
  await ws.request("app.subscribe", { sinceSeq: snap.lastSeq });
  kivo = await ws.request("bots.create", {
    name: "Kivo",
    avatar: { shape: "crane", color: "teal" },
    connectionId: "mock-a",
    isPrimary: true,
  });
  // The run waits on the mock engine's question, so it stays active while the test calls tools.
  hostRun = (
    await ws.request("chat.send", { botId: kivo.id, text: "/mock question", clientId: "q1" })
  ).run;
  await until(() => daemon.store.runs.get(hostRun.id)?.status === "waiting_user", "Kivo waiting");
  const sessionId = daemon.store.runs.get(hostRun.id)?.sessionId ?? "";
  tools = await connectTools(
    `${daemon.origin}/mcp`,
    daemon.tokens.issue(kivo.id, sessionId, "bot"),
  );
});

afterAll(async () => {
  await tools?.close();
  ws?.close();
  await daemon?.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe("the browser per bot", () => {
  test("it is off until Settings and the bot's own switch are both on", async () => {
    expect((await ws.request("app.snapshot", {})).settings.screen).toBe(false);
    const off = await tools.call("browser_open", { url: "https://example.com/" });
    expect(off).toMatchObject({ isError: true });
    expect(off.text).toContain("Settings");
    await ws.request("app.setSettings", { screen: true });
    const botOff = await tools.call("browser_snapshot");
    expect(botOff.text).toContain("Screen tab");
    const status = await ws.request("screen.update", { botId: kivo.id, enabled: true });
    expect(status).toMatchObject({ available: true, botEnabled: true, enabled: true });
  });

  test("a new site raises a card naming it, and Allow opens the page", async () => {
    const opened = tools.call("browser_open", { url: "https://example.com/" });
    await until(() => pendingCard() !== undefined, "the site card");
    const card = pendingCard();
    expect(card).toMatchObject({
      toolKind: "browser",
      title: "Allow example.com for this bot",
      detail: "https://example.com/",
      canAlwaysAllow: false,
    });
    await ws.request("approvals.respond", { id: card?.id ?? "", decision: "allow_once" });
    const result = await opened;
    expect(result.isError).toBe(false);
    expect(result.text).toContain("Example");
    const status = await ws.request("screen.status", { botId: kivo.id });
    expect(status).toMatchObject({ state: "open", sites: ["example.com"], openCount: 1 });
    expect(ws.live.some((e) => e.type === "screen.updated" && e.status.state === "open")).toBe(
      true,
    );
  });

  test("typing into a password field asks every time; No types nothing", async () => {
    const typed = tools.call("browser_type", { ref: "e1", text: "hunter2" });
    await until(() => pendingCard() !== undefined, "the password card");
    const card = pendingCard();
    expect(card?.title).toBe("Type into a password field on example.com");
    expect(JSON.stringify(card)).not.toContain("hunter2");
    await ws.request("approvals.respond", { id: card?.id ?? "", decision: "deny" });
    expect(await typed).toMatchObject({ isError: true });
    expect(driver.open()[0]?.typed).toEqual([]);
  });

  test("frames reach a watching page, and stop when it stops watching", async () => {
    await ws.request("screen.watch", { botId: kivo.id, watching: true });
    await until(() => ws.live.some((e) => e.type === "screen.frame"), "a frame");
    await ws.request("screen.watch", { botId: kivo.id, watching: false });
    await until(() => driver.open()[0]?.casting === null, "the screencast to stop");
  });

  test("Take over holds the bot's tools until Give back", async () => {
    await expect(
      ws.request("screen.input", { botId: kivo.id, input: { kind: "key", key: "Enter" } }),
    ).rejects.toThrow("Take over");
    const taken = await ws.request("screen.control", { botId: kivo.id, control: "user" });
    expect(taken.control).toBe("user");
    await ws.request("screen.input", { botId: kivo.id, input: { kind: "text", text: "hi" } });
    let done = false;
    const snapshot = tools.call("browser_snapshot").then((r) => {
      done = true;
      return r;
    });
    await Bun.sleep(100);
    expect(done).toBe(false);
    expect(daemon.store.runs.get(hostRun.id)?.status).toBe("waiting_user");
    await ws.request("screen.control", { botId: kivo.id, control: "bot" });
    expect((await snapshot).text).toContain("Password");
  });

  test("a screenshot comes back as an image to an engine that takes images", async () => {
    const connection = daemon.store.connections.get("mock-a");
    if (!connection) throw new Error("no mock-a");
    daemon.store.connections.upsert({
      ...connection,
      capabilities: { ...connection.capabilities, images: true },
    });
    const result = await tools.client.callTool({ name: "browser_screenshot", arguments: {} });
    const content = result.content as Array<{ type: string; mimeType?: string }>;
    expect(content.map((c) => c.type)).toEqual(["text", "image"]);
    expect(content[1]?.mimeType).toBe("image/png");
    daemon.store.connections.upsert(connection);
  });

  test("Settings off closes every browser; deleting the bot removes its folder", async () => {
    await ws.request("app.setSettings", { screen: false });
    await until(() => driver.open().length === 0, "the browser to close");
    const folder = join(dir, "bots", kivo.id, "browser");
    expect(existsSync(folder)).toBe(true);
    await ws.request("chat.stop", { botId: kivo.id }).catch(() => {});
    await ws.request("bots.delete", { id: kivo.id });
    await until(() => !existsSync(folder), "the browser folder to go");
  });
});

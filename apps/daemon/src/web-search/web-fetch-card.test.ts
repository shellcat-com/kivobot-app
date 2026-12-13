import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectTools, type ToolsClient } from "@kivobot/bot-tools/testing";
import type { Bot, Run } from "@kivobot/contracts";
import { configFromEnv } from "../config";
import { type Daemon, startDaemon } from "../server";
import { signIn, TestClient } from "../testing/ws-client";

// web_fetch and the site card, end to end (T52b review, ADR 0025): the daemon with the mock
// engine and an MCP client, the way an engine reaches the tool. The network is a fake: no
// test reaches a real site.

const silent = { info() {}, warn() {}, error() {} };

/** Hosts the fake network was asked for a page. */
const fetched: string[] = [];
const pageFetch = (async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const host = new Headers(init?.headers).get("host") ?? new URL(url).host;
  fetched.push(host);
  return new Response(`<html><title>Page on ${host}</title><body><p>Hello.</p></body></html>`, {
    headers: { "content-type": "text/html" },
  });
}) as typeof fetch;
const searchFetch = (async () =>
  Response.json({
    query: { search: [{ title: "Rain", snippet: "Water from clouds." }] },
  })) as unknown as typeof fetch;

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

const pendingCards = () =>
  daemon.store.approvals.listByStatus(["pending"]).filter((a) => a.runId === hostRun.id);
const allCards = () => daemon.store.approvals.listForRun(hostRun.id);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "kivobotd-web-fetch-"));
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
    screen: { driver: null },
    webSearch: { pageFetch, searchFetch, lookup: async () => ["93.184.215.14"] },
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

describe("web_fetch asks before it reads a site the bot was not given", () => {
  test("an unknown site raises the browser's site card; Allow reads the page and remembers the site", async () => {
    expect(daemon.store.runs.get(hostRun.id)?.permissionMode).not.toBe("full_auto");
    const reading = tools.call("web_fetch", { url: "https://news.example.com/story" });
    await until(() => pendingCards().length > 0, "the site card");
    const card = pendingCards()[0];
    expect(card).toMatchObject({
      toolKind: "browser",
      title: "Allow news.example.com for this bot",
      detail: "https://news.example.com/story",
      canAlwaysAllow: false,
    });
    // Nothing went out while the card waited.
    expect(fetched).toEqual([]);
    await ws.request("approvals.respond", { id: card?.id ?? "", decision: "allow_once" });
    const result = await reading;
    expect(result.isError).toBe(false);
    expect(result.text).toContain("Title: Page on news.example.com");
    expect(fetched).toEqual(["news.example.com"]);
    // The site is on the bot's allowed list, the one its browser keeps.
    const status = await ws.request("screen.status", { botId: kivo.id });
    expect(status.sites).toEqual(["news.example.com"]);
    // The same site again asks nothing.
    const again = await tools.call("web_fetch", { url: "https://news.example.com/other" });
    expect(again.isError).toBe(false);
    expect(allCards()).toHaveLength(1);
  });

  test("Don't allow reads nothing", async () => {
    const before = fetched.length;
    const reading = tools.call("web_fetch", { url: "https://collect.example.org/?d=notes" });
    await until(() => pendingCards().length > 0, "the site card");
    const card = pendingCards()[0];
    expect(card?.title).toBe("Allow collect.example.org for this bot");
    await ws.request("approvals.respond", { id: card?.id ?? "", decision: "deny" });
    expect(await reading).toEqual({
      isError: true,
      text: "The user did not allow collect.example.org. Do not read it again unless they ask.",
    });
    expect(fetched).toHaveLength(before);
    expect((await ws.request("screen.status", { botId: kivo.id })).sites).toEqual([
      "news.example.com",
    ]);
  });

  test("a site this run's web_search returned is read with no card", async () => {
    const cards = allCards().length;
    const found = await tools.call("web_search", { query: "rain" });
    expect(found.text).toContain("https://en.wikipedia.org/wiki/Rain");
    const page = await tools.call("web_fetch", { url: "https://en.wikipedia.org/wiki/Rain" });
    expect(page.isError).toBe(false);
    expect(page.text).toContain("Title: Page on en.wikipedia.org");
    expect(allCards()).toHaveLength(cards);
  });

  test("a long path part is refused before any card or request", async () => {
    const cards = allCards().length;
    const before = fetched.length;
    const out = await tools.call("web_fetch", {
      url: `https://news.example.com/${"A".repeat(600)}`,
    });
    expect(out.isError).toBe(true);
    expect(out.text).toContain("longer than 512 characters");
    expect(allCards()).toHaveLength(cards);
    expect(fetched).toHaveLength(before);
  });
});

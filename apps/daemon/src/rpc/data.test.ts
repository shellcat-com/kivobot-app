import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import type { Bot, Item } from "@kivobot/contracts";
import { createMemoryStore, testRuntime } from "@kivobot/core/testing";
import { openStore } from "@kivobot/store";
import { configFromEnv } from "../config";
import { type Daemon, startDaemon } from "../server";
import { RpcError_, signIn, TestClient } from "../testing/ws-client";
import { chatMarkdown, exportItems, fileSlug, folderBytes, HistoryClears } from "./data";
import { makeZip } from "./zip";

// data.paths, data.exportBot, data.clearHistory, and usage.history over the socket (T35), on
// the mock engine.

const silent = { info() {}, warn() {}, error() {} };
const avatar = { shape: "crane", color: "teal" } as const;

let dir: string;
let daemon: Daemon;
let ws: TestClient;
let kivo: Bot;

async function failure(call: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await call;
  } catch (error) {
    if (error instanceof RpcError_) return error.error;
    throw error;
  }
  throw new Error("the call did not fail");
}

async function history(botId: string): Promise<Item[]> {
  return (await ws.request("chat.history", { botId, limit: 200 })).items;
}

/** The files in a zip, by name, read with nothing but the zip's own directory. */
function unzip(bytes: Uint8Array): Record<string, string> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  expect(view.getUint32(end, true)).toBe(0x06054b50);
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const out: Record<string, string> = {};
  for (let i = 0; i < count; i++) {
    expect(view.getUint32(at, true)).toBe(0x02014b50);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const offset = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const localName = view.getUint16(offset + 26, true);
    const start = offset + 30 + localName;
    const data = inflateRawSync(bytes.subarray(start, start + size));
    expect(Bun.hash.crc32(data) >>> 0).toBe(view.getUint32(at + 16, true));
    out[name] = new TextDecoder().decode(data);
    at += 46 + nameLength;
  }
  return out;
}

async function waitEnded(runId: string): Promise<void> {
  const end = Date.now() + 10_000;
  for (;;) {
    const run = await ws.request("runs.get", { id: runId });
    if (run.run.endedAt !== null) return;
    if (Date.now() > end) throw new Error("the run did not end");
    await Bun.sleep(20);
  }
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "kivobotd-data-"));
  daemon = await startDaemon(
    configFromEnv({
      KIVOBOT_DEV: "1",
      KIVOBOT_PORT: "0",
      KIVOBOT_DATA_DIR: dir,
      KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
      KIVOBOT_WEB_DIR: join(dir, "no-web"),
      KIVOBOT_MOCK_DELAY_SCALE: "0",
    }),
    { log: silent },
  );
  ws = await TestClient.connect(daemon.origin, await signIn(daemon.launchUrl()));
  const snap = await ws.request("app.snapshot", {});
  await ws.request("app.subscribe", { sinceSeq: snap.lastSeq });
  kivo = await ws.request("bots.create", { name: "Kivo", avatar, connectionId: "mock-a" });
  const { run } = await ws.request("chat.send", {
    botId: kivo.id,
    text: "Say hello",
    clientId: "c1",
  });
  await waitEnded(run.id);
});

afterAll(async () => {
  ws?.close();
  await daemon?.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe("data.paths", () => {
  test("lists each place with a size, home written as ~", async () => {
    const { paths } = await ws.request("data.paths", {});
    expect(paths.map((p) => p.kind)).toEqual([
      "data",
      "database",
      "workspaces",
      "logs",
      "appIcons",
    ]);
    const data = paths.find((p) => p.kind === "data");
    expect(data?.bytes).toBeGreaterThan(0);
    expect(paths.find((p) => p.kind === "database")?.bytes).toBeGreaterThan(0);
    for (const p of paths) expect(p.path.startsWith(process.env.HOME ?? "/nowhere")).toBe(false);
  });
});

describe("data.exportBot", () => {
  test("gives the chat as Markdown and JSON in one zip", async () => {
    const result = await ws.request("data.exportBot", { botId: kivo.id });
    expect(result.fileName).toMatch(/^kivo-chat-\d{4}-\d{2}-\d{2}\.zip$/);
    const bytes = Buffer.from(result.zipBase64, "base64");
    expect(bytes.length).toBe(result.bytes);
    const files = unzip(bytes);
    expect(Object.keys(files).sort()).toEqual(["kivo-chat.json", "kivo-chat.md"]);
    expect(files["kivo-chat.md"]).toContain("# Chat with Kivo");
    expect(files["kivo-chat.md"]).toContain("Say hello");
    const json = JSON.parse(files["kivo-chat.json"] ?? "{}");
    expect(json.bot).toEqual({ id: kivo.id, name: "Kivo", slug: "kivo" });
    expect(json.items.some((i: Item) => i.kind === "user_message")).toBe(true);
  });

  test("refuses a bot that does not exist", async () => {
    expect((await failure(ws.request("data.exportBot", { botId: "nope" }))).code).toBe("not_found");
  });
});

describe("data.exportGroup (T46)", () => {
  test("gives a group chat as Markdown and JSON in one zip, each line under its speaker", async () => {
    const scout = await ws.request("bots.create", {
      name: "Scout",
      avatar: { shape: "fox", color: "amber" },
      connectionId: "mock-b",
    });
    const group = await ws.request("groups.create", {
      name: "Launch team!",
      memberIds: [kivo.id, scout.id],
    });
    const { run } = await ws.request("chat.send", {
      groupId: group.id,
      text: "/mock hello What is the plan?",
      clientId: "g-export",
    });
    await waitEnded(run.id);

    const result = await ws.request("data.exportGroup", { groupId: group.id });
    expect(result.fileName).toMatch(/^launch-team-chat-\d{4}-\d{2}-\d{2}\.zip$/);
    const bytes = Buffer.from(result.zipBase64, "base64");
    expect(bytes.length).toBe(result.bytes);
    const files = unzip(bytes);
    expect(Object.keys(files).sort()).toEqual(["launch-team-chat.json", "launch-team-chat.md"]);
    const md = files["launch-team-chat.md"] ?? "";
    expect(md).toStartWith("# Launch team!\n\nBots: Kivo, Scout");
    expect(md).toContain("**You** · ");
    expect(md).toContain("What is the plan?");
    expect(md).toMatch(/\*\*Kivo\*\* · .*\n\nHello/);
    const json = JSON.parse(files["launch-team-chat.json"] ?? "{}");
    expect(json.group).toMatchObject({ id: group.id, name: "Launch team!", leadId: kivo.id });
    expect(json.group.members.map((m: { name: string }) => m.name).sort()).toEqual([
      "Kivo",
      "Scout",
    ]);
    expect(json.items.every((i: Item) => i.groupId === group.id)).toBe(true);
    expect(json.items.some((i: Item) => i.kind === "bot_message")).toBe(true);
    // The bots' own chats stay out of it.
    expect(json.items.some((i: Item) => i.kind === "user_message" && i.text === "Say hello")).toBe(
      false,
    );
  });

  test("refuses a group that does not exist", async () => {
    const error = await failure(ws.request("data.exportGroup", { groupId: "nope" }));
    expect(error.code).toBe("not_found");
  });
});

describe("data.clearHistory", () => {
  test("hides the chat at once and brings it back on Undo", async () => {
    const before = await history(kivo.id);
    expect(before.length).toBeGreaterThan(0);
    const cleared = await ws.request("data.clearHistory", { botId: kivo.id });
    expect(cleared.count).toBeGreaterThanOrEqual(before.length);
    expect(Date.parse(cleared.undoUntil ?? "")).toBeGreaterThan(Date.now() + 8_000);
    expect(await history(kivo.id)).toEqual([]);
    const page = await ws.request("chat.history", { botId: kivo.id, limit: 200 });
    expect(page.hasMore).toBe(false);
    // An export during the window leaves the hidden rows out of both files.
    const during = unzip(
      Buffer.from((await ws.request("data.exportBot", { botId: kivo.id })).zipBase64, "base64"),
    );
    expect(during["kivo-chat.md"]).not.toContain("Say hello");
    expect(JSON.parse(during["kivo-chat.json"] ?? "{}").items).toEqual([]);
    const undone = await ws.request("data.clearHistory", { botId: kivo.id, undo: true });
    expect(undone).toEqual({ count: cleared.count, undoUntil: null });
    expect((await history(kivo.id)).map((i) => i.id)).toEqual(before.map((i) => i.id));
    // Nothing to undo now.
    expect((await ws.request("data.clearHistory", { botId: kivo.id, undo: true })).count).toBe(0);
    // Every page was told: hidden, then restored, for the same rows.
    const told = ws.events
      .map((f) => f.e)
      .filter((e) => e.type === "chat.cleared" && e.botId === kivo.id);
    expect(told.map((e) => (e.type === "chat.cleared" ? e.phase : null))).toEqual([
      "hidden",
      "restored",
    ]);
  });

  test("refuses while the bot is working", async () => {
    const { run } = await ws.request("chat.send", {
      botId: kivo.id,
      text: "/mock question",
      clientId: "c-busy",
    });
    const error = await failure(ws.request("data.clearHistory", { botId: kivo.id }));
    expect(error.code).toBe("conflict");
    expect(error.message).toContain("Stop it first");
    await ws.request("chat.stop", { botId: kivo.id });
    await waitEnded(run.id);
  });
});

describe("usage.history", () => {
  test("covers 30 days and counts the runs of today", async () => {
    const result = await ws.request("usage.history", {});
    expect(result.days).toHaveLength(30);
    expect(result.days.at(-1)?.day).toBe(result.to);
    expect(result.total.runs).toBeGreaterThanOrEqual(1);
    expect(result.bots[0]?.botId).toBe(kivo.id);
    expect(result.connections[0]?.connectionId).toBe("mock-a");
    expect((await ws.request("usage.history", { days: 7 })).days).toHaveLength(7);
  });
});

describe("history clears", () => {
  function setup(undoMs: number) {
    const store = createMemoryStore();
    const t = testRuntime({ store });
    const bot = t.runtime.bots.create({
      name: "Kivo",
      avatar,
      connectionId: "mock-a",
      isPrimary: true,
    });
    t.runtime.bots.greetUser("Sam");
    const clears = new HistoryClears(t.runtime, undoMs);
    return { ...t, store, bot: store.bots.get(bot.id) as Bot, clears };
  }

  test("deletes the rows when the window ends, and clears the roster preview", async () => {
    const { store, bot, clears } = setup(30);
    expect(bot.status.preview).not.toBe("");
    expect(clears.clear(bot).count).toBe(1);
    expect(store.bots.get(bot.id)?.status.preview).toBe("");
    expect(store.items.latestCreatedAt(bot.id)).not.toBeNull();
    await Bun.sleep(80);
    expect(store.items.latestCreatedAt(bot.id)).toBeNull();
    expect(clears.undo(bot.id)).toBe(0);
  });

  test("each step sends chat.cleared; Undo keeps a preview newer than the clear", () => {
    const t = setup(10_000);
    const told: string[] = [];
    t.runtime.hub.subscribe({
      event: (_seq, e) => {
        if (e.type === "chat.cleared") told.push(e.phase);
      },
    });
    t.clears.clear(t.bot);
    // A new message arrives during the window and sets the preview.
    const now = t.store.bots.get(t.bot.id) as Bot;
    t.store.bots.update({ ...now, status: { ...now.status, preview: "Newer" } });
    t.clears.undo(t.bot.id);
    expect(t.store.bots.get(t.bot.id)?.status.preview).toBe("Newer");
    t.clears.clear(t.store.bots.get(t.bot.id) as Bot);
    t.clears.finishAll();
    expect(t.store.items.latestCreatedAt(t.bot.id)).toBeNull();
    expect(told).toEqual(["hidden", "restored", "hidden", "deleted"]);
  });

  test("an export counts bytes as it reads, refuses a chat too large, and keeps helpers' items", () => {
    const t = setup(10_000);
    const first = t.store.items.history(t.bot.id, { limit: 5, mainChatOnly: false }).items[0];
    if (!first) throw new Error("no greeting");
    t.store.items.insert({
      ...first,
      id: `${first.id}H`,
      createdAt: new Date(Date.parse(first.createdAt) + 1000).toISOString(),
      fromHelper: true,
    });
    const items = exportItems(t.store, t.bot.id, null);
    expect(items.map((i) => i.fromHelper)).toEqual([false, true]);
    expect(chatMarkdown(t.bot, items, "UTC")).toContain("(helper)");
    expect(() => exportItems(t.store, t.bot.id, null, 10)).toThrow("too long to export");
    // Rows hidden by a clear are left out.
    expect(exportItems(t.store, t.bot.id, first.createdAt).map((i) => i.id)).toEqual([
      `${first.id}H`,
    ]);
  });

  test("Undo puts the preview back, and an empty chat clears nothing", () => {
    const { store, bot, clears } = setup(10_000);
    clears.clear(bot);
    expect(clears.undo(bot.id)).toBe(1);
    expect(store.bots.get(bot.id)?.status.preview).toBe(bot.status.preview);
    clears.finish(bot.id);
    expect(store.items.latestCreatedAt(bot.id)).not.toBeNull();
    store.items.deleteForBot(bot.id, "2999-01-01T00:00:00.000Z");
    expect(clears.clear(bot)).toEqual({ count: 0, undoUntil: null });
  });
});

describe("helpers", () => {
  test("folder sizes skip links, count a missing folder as empty, and give up on a huge one", async () => {
    const root = mkdtempSync(join(tmpdir(), "kivobotd-size-"));
    try {
      mkdirSync(join(root, "a"));
      writeFileSync(join(root, "a", "one.txt"), "12345");
      writeFileSync(join(root, "two.txt"), "123");
      symlinkSync("/usr", join(root, "link"));
      expect(await folderBytes(root, Date.now() + 5_000)).toBe(8);
      expect(await folderBytes(root, Date.now() + 5_000, 2)).toBeNull();
      expect(await folderBytes(join(root, "missing"), Date.now() + 5_000)).toBe(0);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  test("an empty zip is valid", () => {
    expect(unzip(makeZip([]))).toEqual({});
  });
});

describe("a daemon that stops", () => {
  test("deletes a chat cleared moments before, so a restart cannot bring it back", async () => {
    const own = mkdtempSync(join(tmpdir(), "kivobotd-data-stop-"));
    try {
      const d = await startDaemon(
        configFromEnv({
          KIVOBOT_DEV: "1",
          KIVOBOT_PORT: "0",
          KIVOBOT_DATA_DIR: own,
          KIVOBOT_WORKSPACE_DIR: join(own, "workspaces"),
          KIVOBOT_WEB_DIR: join(own, "no-web"),
          KIVOBOT_MOCK_DELAY_SCALE: "0",
          KIVOBOT_ENGINES: "none",
        }),
        { log: silent },
      );
      const bot = d.runtime.bots.create({
        name: "Kivo",
        avatar,
        connectionId: "mock-a",
        isPrimary: true,
      });
      d.runtime.bots.greetUser("Sam");
      const client = await TestClient.connect(d.origin, await signIn(d.launchUrl()));
      const cleared = await client.request("data.clearHistory", { botId: bot.id });
      expect(cleared.count).toBe(1);
      client.close();
      await d.stop();
      const store = openStore({ dataDir: own });
      try {
        expect(store.items.latestCreatedAt(bot.id)).toBeNull();
      } finally {
        store.close();
      }
    } finally {
      rmSync(own, { recursive: true, force: true });
    }
  });
});

describe("fileSlug", () => {
  test("keeps letters, digits, and dashes, with a fallback", () => {
    expect(fileSlug("Launch team!", "group")).toBe("launch-team");
    expect(fileSlug("  Café  crew_2 ", "group")).toBe("cafe-crew-2");
    expect(fileSlug("🚀🚀", "group")).toBe("group");
  });
});

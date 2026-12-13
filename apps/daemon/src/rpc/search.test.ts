import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import type { Attachment, Bot, Item } from "@kivobot/contracts";
import { attachmentsOf } from "../attachments";
import { configFromEnv } from "../config";
import { startSearchIndexer } from "../search";
import { type Daemon, startDaemon } from "../server";
import { RpcError_, signIn, TestClient } from "../testing/ws-client";
import { chatMarkdown, exportFiles, zipFileName } from "./data";

// search.query and search.days over the socket (T38), on the mock engine, plus the files
// of a chat in data.exportBot and the background build of the index.

const silent = { info() {}, warn() {}, error() {} };
const avatar = { shape: "crane", color: "teal" } as const;

let dir: string;
let daemon: Daemon;
let ws: TestClient;
let kivo: Bot;
let scout: Bot;

async function failure(call: Promise<unknown>): Promise<{ code: string; message: string }> {
  try {
    await call;
  } catch (error) {
    if (error instanceof RpcError_) return error.error;
    throw error;
  }
  throw new Error("the call did not fail");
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

async function send(bot: Bot, text: string, attachments?: string[]): Promise<void> {
  const { run } = await ws.request("chat.send", {
    botId: bot.id,
    text,
    clientId: `c-${Math.random()}`,
    ...(attachments ? { attachments } : {}),
  });
  await waitEnded(run.id);
}

/** Every file in a zip, by name. */
function unzip(bytes: Uint8Array): Record<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const end = bytes.length - 22;
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  const out: Record<string, Uint8Array> = {};
  for (let i = 0; i < count; i++) {
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const offset = view.getUint32(at + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    const start = offset + 30 + view.getUint16(offset + 26, true);
    out[name] = new Uint8Array(inflateRawSync(bytes.subarray(start, start + size)));
    at += 46 + nameLength;
  }
  return out;
}

const search = (params: Parameters<typeof ws.request<"search.query">>[1]) =>
  ws.request("search.query", params);

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "kivobotd-search-"));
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
  scout = await ws.request("bots.create", { name: "Scout", avatar, connectionId: "mock-a" });
  await send(kivo, "Plan the quarterly review");
  await send(scout, "Draft the quarterly newsletter");
});

afterAll(async () => {
  ws?.close();
  await daemon?.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe("search.query", () => {
  test("finds the user's messages across bots, newest first, with marks", async () => {
    const result = await search({ text: "quarterly" });
    expect(result.indexing).toBeNull();
    const mine = result.hits.filter((h) => h.kind === "user_message");
    expect(mine.map((h) => h.botId)).toEqual([scout.id, kivo.id]);
    const [first] = mine;
    expect(first?.excerpt).toBe("Draft the quarterly newsletter");
    expect(first?.marks.map(([s, e]) => first.excerpt.slice(s, e))).toEqual(["quarterly"]);
    expect(Date.parse(first?.createdAt ?? "")).toBeGreaterThan(0);
    expect(first?.runId).not.toBeNull();
  });

  test("filters by bot and by kind, and reads quotes and -word", async () => {
    const own = await search({ text: "quarterly", botId: kivo.id, kind: "mine" });
    expect(own.hits.map((h) => h.excerpt)).toEqual(["Plan the quarterly review"]);
    const phrase = await search({ text: '"quarterly newsletter"', kind: "mine" });
    expect(phrase.hits.map((h) => h.botId)).toEqual([scout.id]);
    const without = await search({ text: "quarterly -newsletter", kind: "mine" });
    expect(without.hits.map((h) => h.botId)).toEqual([kivo.id]);
    const future = await search({ text: "quarterly", from: "2099-01-01T00:00:00.000Z" });
    expect(future.hits).toEqual([]);
  });

  test("finds the bot's replies", async () => {
    const replies = await search({ text: "quarterly", kind: "replies" });
    const items = (await ws.request("chat.history", { botId: kivo.id, limit: 50 })).items;
    const reply = items.find((i) => i.kind === "bot_message") as Item & { text: string };
    const word = reply.text.match(/[A-Za-z]{4,}/)?.[0] ?? "";
    const found = await search({ text: word, kind: "replies", botId: kivo.id });
    expect(found.hits.map((h) => h.itemId)).toContain(reply.id);
    expect(replies.hits.every((h) => h.kind === "bot_message")).toBe(true);
  });

  test("nothing to look for gives no hits; a bad cursor is refused", async () => {
    expect((await search({ text: "  -only " })).hits).toEqual([]);
    // Past 12 words the rest are left out, and the result says how many.
    const long = await search({ text: `quarterly ${"plan ".repeat(13)}` });
    expect(long.ignoredTerms).toBe(2);
    expect((await search({ text: "quarterly\u0000" })).hits.length).toBeGreaterThan(0);
    expect((await failure(search({ text: "plan", cursor: "abc" }))).code).toBe("invalid");
  });
});

describe("search.days", () => {
  test("lists the days with messages, with the first message of each", async () => {
    const { days } = await ws.request("search.days", { botId: kivo.id });
    expect(days).toHaveLength(1);
    const items = (await ws.request("chat.history", { botId: kivo.id, limit: 50 })).items;
    const messages = items.filter((i) => i.kind === "user_message" || i.kind === "bot_message");
    expect(days[0]?.count).toBe(messages.length);
    expect(days[0]?.firstItemId).toBe(messages[0]?.id ?? "");
    expect((await failure(ws.request("search.days", { botId: "nope" }))).code).toBe("not_found");
  });
});

describe("clear and delete", () => {
  test("a cleared chat leaves search at once, comes back on Undo, and is gone once deleted", async () => {
    const extra = await ws.request("bots.create", {
      name: "Temp",
      avatar,
      connectionId: "mock-a",
    });
    await send(extra, "Find the zebra report");
    expect((await search({ text: "zebra" })).hits.length).toBeGreaterThan(0);
    await ws.request("data.clearHistory", { botId: extra.id });
    expect((await search({ text: "zebra" })).hits).toEqual([]);
    expect((await ws.request("search.days", { botId: extra.id })).days).toEqual([]);
    await ws.request("data.clearHistory", { botId: extra.id, undo: true });
    expect((await search({ text: "zebra" })).hits.length).toBeGreaterThan(0);
    await ws.request("bots.delete", { id: extra.id });
    expect((await search({ text: "zebra" })).hits).toEqual([]);
  });
});

describe("data.exportBot with files", () => {
  test("puts attached files in the zip and lists them in the Markdown", async () => {
    const files = attachmentsOf(daemon.runtime)?.files;
    if (!files) throw new Error("no attachment files");
    const a = files.save({
      botId: kivo.id,
      name: "notes for Q4.txt",
      mime: "text/plain",
      data: new TextEncoder().encode("q4 notes"),
    });
    await send(kivo, "Here are my notes", [a.id]);
    const result = await ws.request("data.exportBot", { botId: kivo.id });
    const zip = unzip(Buffer.from(result.zipBase64, "base64"));
    const path = zipFileName(a);
    expect(path).toBe(`attachments/${a.id}-notes_for_Q4.txt`);
    expect(new TextDecoder().decode(zip[path])).toBe("q4 notes");
    const md = new TextDecoder().decode(zip["kivo-chat.md"]);
    expect(md).toContain(`- Attached: [notes for Q4.txt](${path})`);
    const json = JSON.parse(new TextDecoder().decode(zip["kivo-chat.json"]));
    expect(json.files).toEqual([
      { attachmentId: a.id, name: "notes for Q4.txt", file: path, left: null },
    ]);
    // The file is found by its name too.
    const hits = (await search({ text: "notes", kind: "files" })).hits;
    expect(hits.map((h) => h.excerpt)).toEqual(["notes for Q4.txt"]);
  });

  test("leaves out files past the cap or gone, and says so", () => {
    const base = {
      kind: "file" as const,
      mime: "text/plain",
      path: "attachments/b/01KATTACH00000000000000001.txt",
    };
    const big: Attachment = {
      ...base,
      id: "01KATTACH00000000000000001",
      name: "big.txt",
      bytes: 8,
    };
    const gone: Attachment = {
      ...base,
      id: "01KATTACH00000000000000002",
      name: "gone.txt",
      bytes: 1,
    };
    const small: Attachment = {
      ...base,
      id: "01KATTACH00000000000000003",
      name: "s.txt",
      bytes: 2,
    };
    const item = {
      id: "01K1TEM0000000000000000001",
      botId: kivo.id,
      runId: null,
      sessionId: null,
      createdAt: "2026-11-23T09:00:00.000Z",
      updatedAt: "2026-11-23T09:00:00.000Z",
      fromHelper: false,
      kind: "user_message" as const,
      text: "",
      queued: false,
      attachments: [big, gone, small],
    };
    const read = (a: Attachment) => (a.id === gone.id ? null : new Uint8Array(a.bytes).fill(65));
    const out = exportFiles([item], 5, read);
    expect(out.entries.map((e) => e.name)).toEqual([zipFileName(small)]);
    expect([...out.list.values()].map((f) => f.left)).toEqual(["too_big", "missing", null]);
    const md = chatMarkdown(kivo, [item], "UTC", out.list);
    expect(md).toContain("- Attached: big.txt (not in this export: it would pass the size limit)");
    expect(md).toContain("- Attached: gone.txt (not in this export: the file is gone)");
    expect(md).toContain(`- Attached: [s.txt](${zipFileName(small)})`);
  });
});

describe("the background build", () => {
  test("steps until done, logs start and end, and stops when asked", async () => {
    let left = 3;
    const events: string[] = [];
    const fake = {
      search: {
        progress: () => (left > 0 ? { done: 3 - left, total: 3 } : null),
        buildStep: () => {
          left -= 1;
          return left > 0 ? { done: 3 - left, total: 3 } : null;
        },
      },
    } as unknown as Parameters<typeof startSearchIndexer>[0];
    const log = { info: (e: string) => events.push(e), warn: () => {}, error: () => {} };
    startSearchIndexer(fake, log, { batch: 1, pauseMs: 0 });
    for (let i = 0; i < 50 && left > 0; i++) await Bun.sleep(5);
    expect(left).toBe(0);
    expect(events).toEqual(["search.index_started", "search.index_built"]);

    left = 5;
    const stopper = startSearchIndexer(fake, log, { batch: 1, pauseMs: 1_000 });
    stopper.stop();
    await Bun.sleep(20);
    expect(left).toBe(5);
  });

  test("a failed step is logged and tried again later", async () => {
    let calls = 0;
    const warned: string[] = [];
    const fake = {
      search: {
        progress: () => ({ done: 0, total: 1 }),
        buildStep: () => {
          calls += 1;
          if (calls === 1) throw new Error("busy");
          return null;
        },
      },
    } as unknown as Parameters<typeof startSearchIndexer>[0];
    const log = { info: () => {}, warn: (e: string) => warned.push(e), error: () => {} };
    startSearchIndexer(fake, log, { retryMs: 5 });
    for (let i = 0; i < 50 && calls < 2; i++) await Bun.sleep(5);
    expect(warned).toEqual(["search.index_failed"]);
    expect(calls).toBe(2);
  });
});

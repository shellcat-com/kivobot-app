import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AppEvent, type Item, RPC_METHODS } from "@kivobot/contracts";
import { longText } from "@kivobot/engine-kit/mock";
import { SchemaTooNewError } from "@kivobot/store";
import { configFromEnv } from "./config";
import { DataFolderInUseError, LOCK_FILE, processStartKey } from "./data-lock";
import { SESSION_TTL_MS, SESSIONS_KEY, sessionHash } from "./http/auth";
import { buildHandlers, HANDLER_FILES } from "./rpc";
import { type Daemon, startDaemon } from "./server";
import { type RpcError_, signIn, TestClient } from "./testing/ws-client";

const avatar = { shape: "kite", color: "sky" } as const;
const silent = { info() {}, warn() {}, error() {} };

function tempDir(): string {
  return mkdtempSync(join(tmpdir(), "kivobotd-"));
}

async function start(dir: string, extra: Record<string, string> = {}): Promise<Daemon> {
  const config = configFromEnv({
    KIVOBOT_DEV: "1",
    KIVOBOT_PORT: "0",
    KIVOBOT_DATA_DIR: dir,
    KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
    KIVOBOT_WEB_DIR: join(dir, "no-web"),
    KIVOBOT_MOCK_DELAY_SCALE: "0.05",
    ...extra,
  });
  return startDaemon(config, { log: silent, connectionCatalog: [] });
}

async function client(daemon: Daemon): Promise<TestClient> {
  const cookie = await signIn(daemon.launchUrl());
  const c = await TestClient.connect(daemon.origin, cookie);
  const snap = await c.request("app.snapshot", {});
  await c.request("app.subscribe", { sinceSeq: snap.lastSeq });
  return c;
}

function upgrade(origin: string, headers: Record<string, string>) {
  return fetch(`${origin}/ws`, {
    headers: {
      connection: "Upgrade",
      upgrade: "websocket",
      "sec-websocket-version": "13",
      "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
      ...headers,
    },
  });
}

describe("rpc handler files", () => {
  test("every method in the RPC table has exactly one handler", () => {
    const handlers = buildHandlers();
    expect([...handlers.keys()].sort()).toEqual([...RPC_METHODS].sort());
  });

  test("a second handler for one method stops the daemon from starting", () => {
    expect(() =>
      buildHandlers({ ...HANDLER_FILES, extra: { "chat.send": () => ({}) as never } }),
    ).toThrow("chat.send has handlers in");
  });
});

describe("local access (master plan 7.1)", () => {
  let dir: string;
  let daemon: Daemon;
  beforeAll(async () => {
    dir = tempDir();
    daemon = await start(dir);
  });
  afterAll(async () => {
    await daemon.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  test("a launch key works once", async () => {
    const launch = daemon.launchUrl();
    await signIn(launch);
    expect(signIn(launch)).rejects.toThrow("401");
  });

  test("the exchange refuses another site's origin", async () => {
    const key = new URL(daemon.launchUrl()).hash.slice(3);
    const res = await fetch(`${daemon.origin}/auth/exchange`, {
      method: "POST",
      headers: { origin: "https://evil.example", "content-type": "application/json" },
      body: JSON.stringify({ key }),
    });
    expect(res.status).toBe(403);
  });

  test("the cookie is HttpOnly and SameSite=Strict", async () => {
    const key = new URL(daemon.launchUrl()).hash.slice(3);
    const res = await fetch(`${daemon.origin}/auth/exchange`, {
      method: "POST",
      headers: { origin: daemon.origin, "content-type": "application/json" },
      body: JSON.stringify({ key }),
    });
    expect(res.headers.get("set-cookie")).toMatch(
      /^kivobot_session=[\w-]+; HttpOnly; SameSite=Strict; Path=\/; Max-Age=2592000$/,
    );
  });

  test("a WebSocket upgrade with no cookie is refused", async () => {
    const res = await upgrade(daemon.origin, { origin: daemon.origin });
    expect(res.status).toBe(401);
  });

  test("a WebSocket upgrade with a wrong cookie is refused", async () => {
    const res = await upgrade(daemon.origin, {
      origin: daemon.origin,
      cookie: "kivobot_session=forged",
    });
    expect(res.status).toBe(401);
  });

  test("a WebSocket upgrade from a wrong Origin is refused, even with the cookie", async () => {
    const cookie = await signIn(daemon.launchUrl());
    expect((await upgrade(daemon.origin, { origin: "https://evil.example", cookie })).status).toBe(
      403,
    );
    expect((await upgrade(daemon.origin, { cookie })).status).toBe(403);
  });

  test("a wrong Host is refused, even with the cookie and Origin", async () => {
    const cookie = await signIn(daemon.launchUrl());
    const res = await upgrade(daemon.origin, {
      origin: daemon.origin,
      cookie,
      host: `rebound.example:${daemon.port}`,
    });
    expect(res.status).toBe(403);
    const health = await fetch(`${daemon.origin}/healthz`, {
      headers: { host: "rebound.example" },
    });
    expect(health.status).toBe(403);
  });

  test("with the cookie, the right Origin, and the right Host, the socket opens and says hello", async () => {
    const cookie = await signIn(daemon.launchUrl());
    const c = await TestClient.connect(daemon.origin, cookie);
    expect(c.hello?.protocol).toBe(1);
    c.close();
  });

  test("localhost works as well as 127.0.0.1", async () => {
    const cookie = await signIn(daemon.launchUrl());
    const localhost = `http://localhost:${daemon.port}`;
    const c = await TestClient.connect(localhost, cookie);
    expect(c.hello).not.toBeNull();
    c.close();
  });

  test("/mcp needs a session token", async () => {
    const res = await fetch(`${daemon.origin}/mcp`, { method: "POST", body: "{}" });
    expect(res.status).toBe(401);
  });

  test("healthz needs no cookie", async () => {
    expect(await (await fetch(`${daemon.origin}/healthz`)).json()).toEqual({
      ok: true,
      version: "0.1.0",
    });
  });
});

describe("requests", () => {
  let dir: string;
  let daemon: Daemon;
  let c: TestClient;
  beforeAll(async () => {
    dir = tempDir();
    daemon = await start(dir);
    c = await client(daemon);
  });
  afterAll(async () => {
    c.close();
    await daemon.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  test("bad params are refused with invalid", async () => {
    const error = await c
      .request("chat.send", { botId: "x" } as never)
      .catch((e: RpcError_) => e.error);
    expect(error).toMatchObject({ code: "invalid" });
  });

  test("an unknown method is refused", async () => {
    const error = await c
      .request("nope.nothing" as never, {} as never)
      .catch((e: RpcError_) => e.error);
    expect(error).toMatchObject({
      code: "invalid",
      message: "There is no method named nope.nothing.",
    });
  });

  test("a later task's method answers not_implemented", async () => {
    for (const [m, p] of [["diagnostics.export", { includeChats: false }]] as const) {
      const error = await c.request(m as never, p as never).catch((e: RpcError_) => e.error);
      expect(error).toMatchObject({ code: "not_implemented" });
    }
  });

  test("connections.list returns the three mock connections in dev mode", async () => {
    const { connections } = await c.request("connections.list", {});
    expect(connections.map((x) => [x.id, x.state])).toEqual([
      ["mock-a", "connected"],
      ["mock-b", "connected"],
      ["mock-c", "not_installed"],
    ]);
  });

  test("app.doctor names no home folder", async () => {
    const report = await c.request("app.doctor", {});
    expect(report.queue.maxConcurrent).toBeGreaterThan(0);
    expect(JSON.stringify(report)).not.toContain(process.env.HOME ?? "/Users/");
  });

  test("app.setSettings merges and broadcasts", async () => {
    const before = c.events.length;
    const settings = await c.request("app.setSettings", {
      userName: "Dev",
      appearance: { lightThemeId: "moss" },
    });
    expect(settings).toMatchObject({
      userName: "Dev",
      appearance: { lightThemeId: "moss", darkThemeId: "kivo", colorScheme: "dark" },
    });
    await c.until(() => c.events.slice(before).some((e) => e.e.type === "settings.updated"));
  });

  test("a bot is created with its workspace, and runs.get and runs.list see its run", async () => {
    const bot = await c.request("bots.create", { name: "Scout", avatar, connectionId: "mock-a" });
    expect(bot.workspacePath).toBe(join(dir, "workspaces", "scout"));
    expect(existsSync(bot.workspacePath)).toBe(true);
    const { run } = await c.request("chat.send", {
      botId: bot.id,
      text: "/mock tools",
      clientId: "t1",
    });
    await c.until(() =>
      c.events.some(
        (e) =>
          e.e.type === "run.updated" && e.e.run.id === run.id && e.e.run.status === "completed",
      ),
    );
    const detail = await c.request("runs.get", { id: run.id });
    expect(detail.items.filter((i) => i.kind === "tool_call")).toHaveLength(5);
    const { runs } = await c.request("runs.list", { limit: 10 });
    expect(runs[0]).toMatchObject({ botId: bot.id, title: "/mock tools", column: "done" });
    const again = await c.request("runs.runAgain", { id: run.id });
    expect(again.status === "queued" || again.status === "starting").toBe(true);
  });
});

describe("events and replay", () => {
  let dir: string;
  let daemon: Daemon;
  afterEach(async () => {
    await daemon.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  test("a client that subscribes after a seq gets every later event, in order, once", async () => {
    dir = tempDir();
    daemon = await start(dir);
    const a = await client(daemon);
    const bot = await a.request("bots.create", { name: "Kivo", avatar, connectionId: "mock-a" });
    const first = await a.request("chat.send", {
      botId: bot.id,
      text: "/mock hello",
      clientId: "1",
    });
    await a.until(() =>
      a.events.some(
        (e) =>
          e.e.type === "run.updated" &&
          e.e.run.id === first.run.id &&
          e.e.run.status === "completed",
      ),
    );
    const mark = a.events.at(-1)?.seq ?? 0;
    const second = await a.request("chat.send", {
      botId: bot.id,
      text: "/mock tools",
      clientId: "2",
    });
    await a.until(() =>
      a.events.some(
        (e) =>
          e.e.type === "run.updated" &&
          e.e.run.id === second.run.id &&
          e.e.run.status === "completed",
      ),
    );

    const cookie = await signIn(daemon.launchUrl());
    const b = await TestClient.connect(daemon.origin, cookie);
    const result = await b.request("app.subscribe", { sinceSeq: mark });
    const expected = a.events.filter((e) => e.seq > mark);
    expect(b.events.map((e) => e.seq)).toEqual(expected.map((e) => e.seq));
    expect(b.events.map((e) => e.e)).toEqual(expected.map((e) => e.e));
    expect(result).toEqual({ replayed: expected.length, lastSeq: expected.at(-1)?.seq ?? mark });
    const seqs = a.events.map((e) => e.seq);
    expect(seqs).toEqual([...new Set(seqs)].sort((x, y) => x - y));
    a.close();
    b.close();
  });

  test("more than 5,000 missing events asks for a resync", async () => {
    dir = tempDir();
    daemon = await start(dir);
    daemon.runtime.hub.commit((emit) => {
      for (let n = 0; n < 5_010; n++) emit({ type: "notice", level: "info", text: String(n) });
    });
    const cookie = await signIn(daemon.launchUrl());
    const c = await TestClient.connect(daemon.origin, cookie);
    const error = await c
      .request("app.subscribe", { sinceSeq: 0 })
      .catch((e: RpcError_) => e.error);
    expect(error).toMatchObject({ code: "resync_required" });
    const last = daemon.runtime.hub.lastSeq();
    expect(await c.request("app.subscribe", { sinceSeq: last - 10 })).toEqual({
      replayed: 10,
      lastSeq: last,
    });
    c.close();
  });

  test("a page that loads mid-stream gets the text so far, then the rest, with nothing lost", async () => {
    dir = tempDir();
    daemon = await start(dir);
    const a = await client(daemon);
    const bot = await a.request("bots.create", { name: "Kivo", avatar, connectionId: "mock-a" });
    const { run } = await a.request("chat.send", {
      botId: bot.id,
      text: "/mock long",
      clientId: "1",
    });
    await a.until(() => a.live.filter((e) => e.type === "item.delta").length > 40);

    // The reload: a new page does snapshot, subscribe, then history.
    const cookie = await signIn(daemon.launchUrl());
    const b = await TestClient.connect(daemon.origin, cookie);
    const snap = await b.request("app.snapshot", {});
    await b.request("app.subscribe", { sinceSeq: snap.lastSeq });
    const history = await b.request("chat.history", { botId: bot.id, limit: 50 });
    const reply = history.items.find((i) => i.kind === "bot_message") as Extract<
      Item,
      { kind: "bot_message" }
    >;
    expect(reply.streaming).toBe(true);
    expect(reply.text.length).toBeGreaterThan(0);

    // Apply what the page would apply after the history page: item.updated replaces, deltas append.
    let text = reply.text;
    const fromHistory = b.events.length;
    const liveFromHistory = b.live.length;
    await b.until(
      () =>
        b.events.some(
          (e) =>
            e.e.type === "run.updated" && e.e.run.id === run.id && e.e.run.status === "completed",
        ),
      40_000,
    );
    const frames: Array<{ kind: "evt"; e: AppEvent } | { kind: "live"; append: string }> = [];
    // Events and live frames arrive on one ordered socket. Rebuild their order from the
    // client's arrival logs: live deltas between two updates simply append.
    for (const e of b.events.slice(fromHistory)) frames.push({ kind: "evt", e: e.e });
    const deltas = b.live
      .slice(liveFromHistory)
      .filter((e) => e.type === "item.delta" && e.itemId === reply.id)
      .map((e) => (e as { append: string }).append);
    const finalUpdate = frames
      .map((f) =>
        f.kind === "evt" && f.e.type === "item.updated" && f.e.item.id === reply.id
          ? f.e.item
          : null,
      )
      .filter(Boolean)
      .at(-1) as Extract<Item, { kind: "bot_message" }>;
    text += deltas.join("");
    expect(text).toBe(longText());
    expect(finalUpdate.text).toBe(longText());
    expect(finalUpdate.streaming).toBe(false);
    a.close();
    b.close();
  }, 60_000);
});

describe("review round 1: the data folder lock", () => {
  test("a second daemon on the same data folder is refused until the first stops", async () => {
    const dir = tempDir();
    try {
      const first = await start(dir);
      const lock = JSON.parse(readFileSync(join(dir, LOCK_FILE), "utf8")) as { pid: number };
      expect(lock.pid).toBe(process.pid);
      const refused = await start(dir).catch((e: unknown) => e);
      expect(refused).toBeInstanceOf(DataFolderInUseError);
      expect((refused as Error).message).toBe(
        `Another KivoBot is already running on this data folder (process ${process.pid}). Stop it first, or set KIVOBOT_DATA_DIR to another folder.`,
      );
      // The refused start touched nothing: the first daemon still works.
      const c = await client(first);
      expect((await c.request("connections.list", {})).connections).toHaveLength(3);
      c.close();
      await first.stop();
      expect(existsSync(join(dir, LOCK_FILE))).toBe(false);
      const second = await start(dir);
      await second.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a lock left by a dead process is taken over", async () => {
    const dir = tempDir();
    try {
      const gone = Bun.spawn(["true"]);
      await gone.exited;
      writeFileSync(
        join(dir, LOCK_FILE),
        JSON.stringify({ pid: gone.pid, startKey: null, takenAt: "2026-11-23T09:00:00.000Z" }),
      );
      const daemon = await start(dir);
      expect(JSON.parse(readFileSync(join(dir, LOCK_FILE), "utf8")).pid).toBe(process.pid);
      await daemon.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a lock whose pid now names another process is taken over", async () => {
    const dir = tempDir();
    try {
      writeFileSync(
        join(dir, LOCK_FILE),
        JSON.stringify({ pid: process.pid, startKey: "Mon Jan  1 00:00:00 2001", takenAt: "x" }),
      );
      const daemon = await start(dir);
      expect(JSON.parse(readFileSync(join(dir, LOCK_FILE), "utf8")).startKey).toBe(
        processStartKey(process.pid),
      );
      await daemon.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a database from a newer build is refused, and the lock is let go", async () => {
    const dir = tempDir();
    try {
      const first = await start(dir);
      first.store.meta.set("schema_version", "999");
      await first.stop();
      const refused = await start(dir).catch((e: unknown) => e);
      expect(refused).toBeInstanceOf(SchemaTooNewError);
      expect((refused as Error).message).toContain(
        "written by a newer KivoBot (database version 999",
      );
      expect(existsSync(join(dir, LOCK_FILE))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("review round 1: sessions survive a restart", () => {
  test("after a restart the old cookie still opens the socket; once expired it does not", async () => {
    const dir = tempDir();
    try {
      const first = await start(dir);
      const cookie = await signIn(first.launchUrl());
      const raw = cookie.split("=")[1] ?? "";
      const stored = first.store.meta.get(SESSIONS_KEY) ?? "";
      expect(stored).not.toContain(raw);
      expect(JSON.parse(stored)).toHaveProperty(sessionHash(raw));
      await first.stop();

      const second = await start(dir);
      const c = await TestClient.connect(second.origin, cookie);
      expect(c.hello?.protocol).toBe(1);
      expect((await c.request("app.snapshot", {})).connections).toHaveLength(3);
      c.close();
      await second.stop();

      const later = await startDaemon(
        configFromEnv({
          KIVOBOT_DEV: "1",
          KIVOBOT_PORT: "0",
          KIVOBOT_DATA_DIR: dir,
          KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
          KIVOBOT_WEB_DIR: join(dir, "no-web"),
        }),
        {
          log: silent,
          now: () => Date.now() + SESSION_TTL_MS + 60_000,
          connectionCatalog: [],
        },
      );
      const res = await upgrade(later.origin, { origin: later.origin, cookie });
      expect(res.status).toBe(401);
      // The expired hash is dropped from storage.
      expect(JSON.parse(later.store.meta.get(SESSIONS_KEY) ?? "{}")).toEqual({});
      await later.stop();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the end of the first run (J1, master plan 4.8)", () => {
  test("the name goes into USER.md and the primary bot asks what it should own", async () => {
    const dir = tempDir();
    const daemon = await start(dir);
    const c = await client(daemon);
    try {
      expect(readFileSync(join(dir, "USER.md"), "utf8")).toContain("Name: \n");
      const kivo = await c.request("bots.create", {
        name: "Kivo",
        avatar,
        connectionId: "mock-a",
        isPrimary: true,
      });
      await c.request("app.setSettings", { userName: "Sam", onboardingDone: true });
      expect(readFileSync(join(dir, "USER.md"), "utf8")).toContain("Name: Sam\n");
      const { items } = await c.request("chat.history", { botId: kivo.id, limit: 10 });
      expect(items).toHaveLength(1);
      expect(items[0]).toMatchObject({ kind: "bot_message", runId: null });
      expect((items[0] as Extract<Item, { kind: "bot_message" }>).text).toContain(
        "What should I own for you?",
      );
      // No model turn: nothing ran.
      expect((await c.request("runs.list", { limit: 10 })).runs).toEqual([]);
      // Saving settings again adds nothing.
      await c.request("app.setSettings", { onboardingDone: true, userName: "Sam" });
      expect((await c.request("chat.history", { botId: kivo.id, limit: 10 })).items).toHaveLength(
        1,
      );
    } finally {
      c.close();
      await daemon.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("a page that reloads (decided cards)", () => {
  test("chat.history sends the answered approval of its page again, with the decision", async () => {
    const dir = tempDir();
    const daemon = await start(dir);
    const first = await client(daemon);
    let second: TestClient | null = null;
    try {
      const bot = await first.request("bots.create", {
        name: "Kivo",
        avatar,
        connectionId: "mock-a",
      });
      const { run } = await first.request("chat.send", {
        botId: bot.id,
        text: "/mock approval",
        clientId: "a1",
      });
      const pending = () =>
        first.events
          .map((e) => e.e)
          .find((e) => e.type === "approval.updated" && e.approval.status === "pending");
      await first.until(() => pending() !== undefined);
      const card = pending();
      if (card?.type !== "approval.updated") throw new Error("no approval card");
      await first.request("approvals.respond", { id: card.approval.id, decision: "allow_once" });
      await first.until(() =>
        first.events.some(
          (e) =>
            e.e.type === "run.updated" && e.e.run.id === run.id && e.e.run.status === "completed",
        ),
      );

      // A new page: the snapshot has no decided card, and the page hears only later events.
      second = await client(daemon);
      const snap = await second.request("app.snapshot", {});
      expect(snap.approvals).toEqual([]);
      const page = await second.request("chat.history", { botId: bot.id, limit: 100 });
      expect(page.items.some((i) => i.kind === "approval")).toBe(true);
      const again = second.events.map((e) => e.e).filter((e) => e.type === "approval.updated");
      expect(again).toHaveLength(1);
      expect(again[0]).toMatchObject({
        approval: { id: card.approval.id, status: "allowed" },
      });
    } finally {
      first.close();
      second?.close();
      await daemon.stop();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

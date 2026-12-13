import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bot, Connection, Item } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { FakeClock } from "@kivobot/core/clock";
import { MemoryService } from "@kivobot/core/memory";
import { testRuntime } from "@kivobot/core/testing";
import { configFromEnv } from "../config";
import { type Daemon, startDaemon } from "../server";
import { RpcError_, signIn, TestClient } from "../testing/ws-client";
import { ChangeLog, type ProviderPort } from "./log";

// Undo for KivoBot actions and the spending card over the socket (T39), on the mock engine.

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

async function newest() {
  const { changes } = await ws.request("changes.recent", {});
  const change = changes[0];
  if (!change) throw new Error("no change");
  return change;
}

async function until(check: () => boolean | Promise<boolean>, label: string): Promise<void> {
  const end = Date.now() + 10_000;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await Bun.sleep(20);
  }
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "kivobotd-changes-"));
  // Mock B bills per token in this file, so the spending limits apply to it.
  process.env.KIVOBOT_MOCK_BILLING = "mock-b=api_key";
  daemon = await startDaemon(
    configFromEnv({
      KIVOBOT_DEV: "1",
      KIVOBOT_PORT: "0",
      KIVOBOT_DATA_DIR: dir,
      KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
      KIVOBOT_WEB_DIR: join(dir, "no-web"),
      KIVOBOT_MOCK_DELAY_SCALE: "0",
    }),
    { log: silent, connectionCatalog: [] },
  );
  ws = await TestClient.connect(daemon.origin, await signIn(daemon.launchUrl()));
  const snap = await ws.request("app.snapshot", {});
  await ws.request("app.subscribe", { sinceSeq: snap.lastSeq });
  kivo = await ws.request("bots.create", { name: "Kivo", avatar, connectionId: "mock-a" });
});

afterAll(async () => {
  ws?.close();
  await daemon?.stop();
  // Kept until now: the provider check reads it again while the daemon runs.
  delete process.env.KIVOBOT_MOCK_BILLING;
  rmSync(dir, { recursive: true, force: true });
});

describe("changes", () => {
  test("a settings change is announced, listed, and undone once", async () => {
    await ws.request("bots.update", { id: kivo.id, instructions: "Answer in French." });
    const change = await newest();
    expect(change).toMatchObject({
      kind: "bot_settings",
      botId: kivo.id,
      title: "Changed Kivo's instructions",
      canUndo: true,
      blocked: null,
      undoneAt: null,
    });
    expect(Date.parse(change.noticeUntil) - Date.parse(change.createdAt)).toBe(10_000);
    await until(
      () => ws.live.some((e) => e.type === "change.recorded" && e.change.id === change.id),
      "the live event",
    );

    const undone = await ws.request("changes.undo", { id: change.id });
    expect(undone.undoneAt).not.toBeNull();
    expect(undone.canUndo).toBe(false);
    expect(daemon.store.bots.get(kivo.id)?.instructions).toBeNull();
    // Undo is not itself a change, and it cannot happen twice.
    expect((await newest()).id).toBe(change.id);
    expect((await failure(ws.request("changes.undo", { id: change.id }))).code).toBe("conflict");
  });

  test("pin, the model picker, and a change to the same value record nothing", async () => {
    const before = (await ws.request("changes.recent", {})).changes.length;
    await ws.request("bots.update", { id: kivo.id, pinned: true });
    await ws.request("bots.update", { id: kivo.id, model: "mock-a-deep", effort: "high" });
    await ws.request("bots.update", { id: kivo.id, job: kivo.job });
    expect((await ws.request("changes.recent", {})).changes).toHaveLength(before);
  });

  test("a thing changed again since cannot be undone, and says why", async () => {
    await ws.request("bots.update", { id: kivo.id, job: "Writes the notes" });
    const first = await newest();
    await ws.request("bots.update", { id: kivo.id, job: "Writes the plans" });
    const { changes } = await ws.request("changes.recent", {});
    const stale = changes.find((c) => c.id === first.id);
    expect(stale?.canUndo).toBe(false);
    expect(stale?.blocked).toBe("This was changed again since. Undo the newer change first.");
    const refused = await failure(ws.request("changes.undo", { id: first.id }));
    expect(refused).toEqual({
      code: "conflict",
      message: "This was changed again since. Undo the newer change first.",
    });
    // The newer one undoes to the first one's value.
    await ws.request("changes.undo", { id: (await newest()).id });
    expect(daemon.store.bots.get(kivo.id)?.job).toBe("Writes the notes");
  });

  test("a renamed bot gets its name back", async () => {
    await ws.request("bots.update", { id: kivo.id, name: "Max" });
    const change = await newest();
    expect(change.title).toBe("Renamed Kivo to Max");
    await ws.request("changes.undo", { id: change.id });
    expect(daemon.store.bots.get(kivo.id)?.name).toBe("Kivo");
  });

  test("a memory edit comes back as it was", async () => {
    const before = await ws.request("memory.get", { scope: "bot", botId: kivo.id });
    await ws.request("memory.set", { scope: "bot", botId: kivo.id, content: "## Notes\n\nNew.\n" });
    const change = await newest();
    expect(change).toMatchObject({ kind: "memory", title: "Edited Kivo's memory" });
    await ws.request("changes.undo", { id: change.id });
    const after = await ws.request("memory.get", { scope: "bot", botId: kivo.id });
    expect(after.content).toBe(before.content);
  });

  test("routines: made, changed, turned off, and deleted, each undone", async () => {
    const schedule = { kind: "cron", expr: "0 9 * * *", tz: "UTC" } as const;
    const routine = await ws.request("routines.create", {
      botId: kivo.id,
      name: "Morning",
      instruction: "Say good morning.",
      schedule,
    });
    const made = await newest();
    expect(made).toMatchObject({
      kind: "routine_created",
      title: 'Made the routine "Morning" for Kivo',
    });

    await ws.request("routines.update", { id: routine.id, enabled: false });
    expect((await newest()).title).toBe('Turned off the routine "Morning"');
    await ws.request("changes.undo", { id: (await newest()).id });
    expect(daemon.store.routines.get(routine.id)?.enabled).toBe(true);

    await ws.request("routines.update", { id: routine.id, instruction: "Say hello." });
    expect((await newest()).title).toBe('Changed the routine "Morning"');
    await ws.request("changes.undo", { id: (await newest()).id });
    expect(daemon.store.routines.get(routine.id)?.instruction).toBe("Say good morning.");

    await ws.request("routines.delete", { id: routine.id });
    const deleted = await newest();
    expect(deleted.title).toBe('Deleted the routine "Morning"');
    // Making it is not undone while it is deleted.
    const { changes } = await ws.request("changes.recent", {});
    expect(changes.find((c) => c.id === made.id)?.blocked).toBe("The routine was deleted already.");
    await ws.request("changes.undo", { id: deleted.id });
    const back = (await ws.request("routines.list", { botId: kivo.id })).routines;
    expect(back.map((r) => [r.name, r.instruction, r.enabled])).toEqual([
      ["Morning", "Say good morning.", true],
    ]);
  });
});

describe("the limit_reached card", () => {
  test("a run on a provider over its limit waits; Run once anyway lets it go", async () => {
    const bea = await ws.request("bots.create", { name: "Bea", avatar, connectionId: "mock-b" });
    expect(daemon.store.connections.get("mock-b")?.billing).toBe("api_key");
    const first = await ws.request("chat.send", {
      botId: bea.id,
      text: "/mock cost 3",
      clientId: "b1",
    });
    await until(() => daemon.store.runs.get(first.run.id)?.status === "completed", "the first run");
    await ws.request("app.setSettings", {
      spendingLimits: { providers: { "mock-b": { dailyUsd: 2, monthlyUsd: null } } },
    });
    const held = await ws.request("chat.send", {
      botId: bea.id,
      text: "/mock hello",
      clientId: "b2",
    });
    const card = async () =>
      (await ws.request("chat.history", { botId: bea.id, limit: 50 })).items.find(
        (i): i is Extract<Item, { kind: "limit_reached" }> => i.kind === "limit_reached",
      );
    await until(async () => (await card()) !== undefined, "the card");
    expect(await card()).toMatchObject({
      runId: held.run.id,
      providerLabel: "Mock B",
      scope: "provider_day",
      limitUsd: 2,
      spentUsd: 3,
      status: "pending",
    });
    expect(daemon.store.runs.get(held.run.id)?.status).toBe("queued");
    const answered = await ws.request("limits.respond", {
      itemId: (await card())?.id ?? "",
      response: "run_once",
    });
    expect(answered).toMatchObject({ kind: "limit_reached", status: "ran_once" });
    await until(() => daemon.store.runs.get(held.run.id)?.status === "completed", "the held run");
    const again = await failure(
      ws.request("limits.respond", { itemId: answered.id, response: "cancel" }),
    );
    expect(again.code).toBe("conflict");
    await ws.request("app.setSettings", { spendingLimits: { providers: {} } });
  });
});

describe("a removed provider", () => {
  test("comes back with its name and switch", async () => {
    const { runtime } = testRuntime({ clock: new FakeClock() });
    const added: string[] = [];
    const updates: unknown[] = [];
    const removed: Connection = {
      ...examples.connection,
      displayName: "Work Claude",
      enabled: false,
    };
    const port: ProviderPort = {
      async add(id) {
        added.push(id);
        runtime.store.connections.upsert({ ...removed, displayName: null, enabled: true });
        return removed;
      },
      update(id, patch) {
        updates.push([id, patch]);
        return removed;
      },
    };
    const local = mkdtempSync(join(tmpdir(), "kivobot-changelog-"));
    try {
      const log = new ChangeLog(runtime, local, () => port);
      const change = log.record("connection_removed", null, "Removed Work Claude from Providers", {
        kind: "connection_removed",
        connection: removed,
      });
      expect(change.canUndo).toBe(true);
      await log.undo(change.id);
      expect(added).toEqual(["claude"]);
      expect(updates).toEqual([
        ["claude", { enabled: false, displayName: "Work Claude", binaryPathOverride: null }],
      ]);
      expect(log.recent()[0]?.blocked).toBeNull();
      expect(log.recent()[0]?.undoneAt).not.toBeNull();
    } finally {
      rmSync(local, { recursive: true, force: true });
    }
  });

  test("changes older than 7 days are dropped", async () => {
    const clock = new FakeClock();
    const { runtime } = testRuntime({ clock });
    const local = mkdtempSync(join(tmpdir(), "kivobot-changelog-"));
    try {
      const log = new ChangeLog(runtime, local);
      log.record("connection_removed", null, "Removed Codex from Providers", {
        kind: "connection_removed",
        connection: { ...examples.connection, id: "codex" },
      });
      expect(log.recent()).toHaveLength(1);
      expect(log.recent()[0]?.blocked).toBe("Providers are not available.");
      clock.advance(7 * 24 * 60 * 60 * 1000 + 1);
      expect(log.recent()).toEqual([]);
      // Kept on disk: a new log reads the same file.
      expect(new ChangeLog(runtime, local).recent()).toEqual([]);
    } finally {
      rmSync(local, { recursive: true, force: true });
    }
  });

  test("undo of a first memory edit removes the file; changes.json is only the user's", async () => {
    const { runtime } = testRuntime({ clock: new FakeClock() });
    const local = mkdtempSync(join(tmpdir(), "kivobot-changelog-"));
    try {
      const log = new ChangeLog(runtime, local);
      const memory = new MemoryService({
        dataDir: local,
        store: runtime.store,
        hub: runtime.hub,
        clock: runtime.clock,
        settings: () => runtime.settings(),
        log: runtime.log,
      });
      const path = memory.path("user", null);
      expect(existsSync(path)).toBe(false);
      expect(log.memoryNow("user", null)).toBeNull();
      memory.set("user", null, "# About me\n", { kind: "user" });
      const change = log.record("memory", null, "Edited the memory every bot shares", {
        kind: "memory",
        scope: "user",
        before: null,
        after: "# About me\n",
      });
      await log.undo(change.id);
      expect(existsSync(path)).toBe(false);
      expect(statSync(join(local, "changes.json")).mode & 0o777).toBe(0o600);
    } finally {
      rmSync(local, { recursive: true, force: true });
    }
  });
});

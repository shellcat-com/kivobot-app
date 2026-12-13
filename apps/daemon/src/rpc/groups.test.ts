import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AppEvent, Bot, Group, Item } from "@kivobot/contracts";
import { configFromEnv } from "../config";
import { type Daemon, startDaemon } from "../server";
import { RpcError_, signIn, TestClient } from "../testing/ws-client";

// groups.* and chat.send with a groupId over the socket (M2, T41), on the mock engine, with
// the services started the way the daemon starts them.

const silent = { info() {}, warn() {}, error() {} };

let dir: string;
let daemon: Daemon;
let ws: TestClient;
let kivo: Bot;
let scout: Bot;
let group: Group;

async function until(check: () => boolean | Promise<boolean>, label: string, ms = 10_000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await Bun.sleep(10);
  }
}

function events<T extends AppEvent["type"]>(type: T): Array<Extract<AppEvent, { type: T }>> {
  return ws.events
    .map((f) => f.e)
    .filter((e): e is Extract<AppEvent, { type: T }> => e.type === type);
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

async function groupItems(): Promise<Item[]> {
  return (await ws.request("groups.history", { groupId: group.id, limit: 200 })).items;
}

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "kivobotd-groups-"));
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
  expect(snap.groups).toEqual([]);
  await ws.request("app.subscribe", { sinceSeq: snap.lastSeq });
  kivo = await ws.request("bots.create", {
    name: "Kivo",
    avatar: { shape: "crane", color: "teal" },
    connectionId: "mock-a",
    isPrimary: true,
  });
  scout = await ws.request("bots.create", {
    name: "Scout",
    avatar: { shape: "fox", color: "amber" },
    connectionId: "mock-b",
  });
});

afterAll(async () => {
  ws?.close();
  await daemon?.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe("group chats over the socket", () => {
  test("groups.create, the snapshot, and groups.list", async () => {
    group = await ws.request("groups.create", {
      name: "Launch team",
      memberIds: [kivo.id, scout.id],
    });
    expect(group).toMatchObject({ name: "Launch team", leadId: kivo.id });
    const snap = await ws.request("app.snapshot", {});
    expect(snap.groups.map((g) => g.id)).toEqual([group.id]);
    expect((await ws.request("groups.list", {})).groups).toHaveLength(1);
    expect(events("group.updated").some((e) => e.group.id === group.id)).toBe(true);
    const bad = await failure(
      ws.request("groups.create", { name: "Solo", memberIds: [kivo.id, kivo.id] }),
    );
    expect(bad.code).toBe("invalid");
  });

  test("chat.send to the group: the lead answers there, not in its own chat", async () => {
    const { item, run } = await ws.request("chat.send", {
      groupId: group.id,
      text: "/mock hello",
      clientId: "g-1",
    });
    expect(item).toMatchObject({ kind: "user_message", groupId: group.id });
    expect(run).toMatchObject({ botId: kivo.id, groupId: group.id });
    await until(
      async () => (await groupItems()).some((i) => i.kind === "bot_message" && !i.streaming),
      "the lead's answer",
    );
    const own = (await ws.request("chat.history", { botId: kivo.id, limit: 200 })).items;
    expect(own.some((i) => i.groupId)).toBe(false);
    await until(
      () => events("group.updated").some((e) => e.group.status.unread > 0),
      "an unread answer",
    );
    await ws.request("groups.markRead", { groupId: group.id });
    const after = (await ws.request("groups.list", {})).groups[0];
    expect(after?.status.unread).toBe(0);
    expect(after?.status.preview).toMatch(/^Kivo: Hello/);
  });

  test("@Scout goes to Scout; a group message is text only", async () => {
    const { run } = await ws.request("chat.send", {
      groupId: group.id,
      text: "@Scout /mock hello",
      clientId: "g-2",
      mentions: [scout.id],
    });
    expect(run.botId).toBe(scout.id);
    await until(
      async () =>
        (await groupItems()).some(
          (i) => i.kind === "bot_message" && i.botId === scout.id && !i.streaming,
        ),
      "Scout's answer",
    );
    const bad = await failure(
      ws.request("chat.send", {
        groupId: group.id,
        text: "hi",
        clientId: "g-3",
        attachments: ["01KATTACH00000000000000001"],
      }),
    );
    expect(bad.code).toBe("invalid");
  });

  test("groups.stop stops the group's runs; groups.export and the hand-off use the group", async () => {
    const { run } = await ws.request("chat.send", {
      groupId: group.id,
      text: "/mock long",
      clientId: "g-4",
    });
    await until(
      () => events("run.updated").some((e) => e.run.id === run.id && e.run.status === "running"),
      "the long run",
    );
    const { stopped } = await ws.request("groups.stop", { groupId: group.id });
    expect(stopped).toBe(1);
    await until(
      () => events("run.updated").some((e) => e.run.id === run.id && e.run.status === "cancelled"),
      "the stop",
    );

    const { markdown } = await ws.request("groups.export", { groupId: group.id, part: "all" });
    expect(markdown).toContain("# Group chat: Launch team");
    expect(markdown).toContain("**Scout**");

    const handoff = await ws.request("chat.handOff", {
      fromBotId: kivo.id,
      fromGroupId: group.id,
      toBotId: scout.id,
      include: "last_answer",
    });
    expect(handoff.trigger).toBe("handoff");
    expect(handoff.groupId).toBeUndefined();
  });

  test("search by bot finds the user's group message for every bot it went to", async () => {
    const { run } = await ws.request("chat.send", {
      groupId: group.id,
      text: "@Kivo @Scout /mock hello zebracrossing",
      clientId: "g-5",
    });
    // Stored under Kivo, the first bot it went to, and found for Scout too.
    expect(run.botId).toBe(kivo.id);
    await until(
      async () =>
        (await ws.request("search.query", { text: "zebracrossing", botId: scout.id })).hits.some(
          (h) => h.kind === "user_message" && h.groupId === group.id,
        ),
      "the user's message, searched by Scout",
    );
  });

  test("search hits in a group carry its id", async () => {
    await until(
      async () =>
        (await ws.request("search.query", { text: "mock engine" })).hits.some(
          (h) => h.groupId === group.id,
        ),
      "a group hit",
    );
  });

  test("groups.update and groups.delete", async () => {
    const paused = await ws.request("groups.update", { id: group.id, paused: true, name: "Team" });
    expect(paused).toMatchObject({ paused: true, name: "Team" });
    await ws.request("groups.delete", { id: group.id });
    expect((await ws.request("groups.list", {})).groups).toEqual([]);
    expect(events("group.deleted").some((e) => e.groupId === group.id)).toBe(true);
    const gone = await failure(ws.request("groups.history", { groupId: group.id, limit: 10 }));
    expect(gone.code).toBe("not_found");
  });
});

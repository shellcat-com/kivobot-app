import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectTools } from "@kivobot/bot-tools/testing";
import type { AppEvent, Bot, Item } from "@kivobot/contracts";
import { botMemoryPath } from "@kivobot/core/prompt";
import { configFromEnv } from "../config";
import { type Daemon, startDaemon } from "../server";
import { RpcError_, signIn, TestClient } from "../testing/ws-client";

// chat.handOff, chat.export, shares.*, bots.snooze, bots.wake, and bots.setPaused over the
// socket (master plan 6.2), on the mock engine, with the services started the way the daemon
// starts them. chat_read is called over /mcp with a session token.

const silent = { info() {}, warn() {}, error() {} };
const avatar = { shape: "crane", color: "teal" } as const;

let dir: string;
let daemon: Daemon;
let ws: TestClient;
let kivo: Bot;
let researcher: Bot;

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

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "kivobotd-handoff-"));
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
  kivo = await ws.request("bots.create", {
    name: "Kivo",
    avatar,
    connectionId: "mock-a",
    isPrimary: true,
  });
  researcher = await ws.request("bots.create", {
    name: "Researcher",
    avatar: { shape: "fox", color: "amber" },
    connectionId: "mock-b",
  });
  const { run } = await ws.request("chat.send", {
    botId: kivo.id,
    text: "Plan the launch",
    clientId: "c1",
  });
  await until(() => daemon.store.runs.get(run.id)?.status === "completed", "Kivo's answer");
});

afterAll(async () => {
  ws?.close();
  await daemon?.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe("chat.handOff and shares.*", () => {
  test("hands off to a bot: one handoff run, both notes, and a grant the user can end", async () => {
    const run = await ws.request("chat.handOff", {
      fromBotId: kivo.id,
      toBotId: researcher.id,
      note: "Check the dates",
      include: "last_answer",
    });
    expect(run).toMatchObject({ botId: researcher.id, trigger: "handoff" });
    await until(() => daemon.store.runs.get(run.id)?.status === "completed", "the handed run");

    const out = (await history(kivo.id)).find((i) => i.kind === "note" && i.note === "handoff_out");
    expect(out).toMatchObject({ ref: researcher.id });
    await until(
      () =>
        events("item.updated").some(
          (e) => e.item.id === out?.id && e.item.kind === "note" && e.item.text.includes("\nDone."),
        ),
      "the note to say Done",
    );
    const incoming = (await history(researcher.id)).find(
      (i) => i.kind === "note" && i.note === "handoff_in",
    );
    expect(incoming).toMatchObject({
      ref: kivo.id,
      text: "Handed over from Kivo.\n> Check the dates",
    });

    const { grants } = await ws.request("shares.list", { botId: researcher.id });
    expect(grants).toHaveLength(1);
    expect(grants[0]).toMatchObject({
      readerBotId: researcher.id,
      sourceBotId: kivo.id,
      reason: "handoff",
    });
    expect(events("share.updated").at(-1)).toMatchObject({ ended: false });

    // chat_read over /mcp with Researcher's token reads Kivo's chat.
    const tools = await connectTools(
      `${daemon.origin}/mcp`,
      daemon.tokens.issue(researcher.id, "s-test", "bot"),
    );
    const read = await tools.call("chat_read", { bot: "Kivo" });
    expect(read.isError).toBe(false);
    expect(read.text).toContain("User: Plan the launch");

    expect(await ws.request("shares.revoke", { id: grants[0]?.id ?? "" })).toEqual({ ok: true });
    expect(events("share.updated").at(-1)).toMatchObject({ ended: true });
    expect((await ws.request("shares.list", { botId: researcher.id })).grants).toEqual([]);
    const refused = await tools.call("chat_read", { bot: "Kivo" });
    expect(refused.isError).toBe(true);
    expect(refused.text).not.toContain("Plan the launch");
    await tools.close();

    // A helper's token sees no tools, chat_read included.
    const helper = await connectTools(
      `${daemon.origin}/mcp`,
      daemon.tokens.issue(researcher.id, "s-test", "helper"),
    );
    expect(await helper.listTools()).toEqual([]);
    await expect(helper.call("chat_read", { bot: "Kivo" })).rejects.toThrow();
    await helper.close();

    expect((await failure(ws.request("shares.revoke", { id: "nope" }))).code).toBe("not_found");
  });

  test("hands off to a new bot, which is made with its folders first", async () => {
    const run = await ws.request("chat.handOff", {
      fromBotId: kivo.id,
      newBot: { name: "Writer", avatar: { shape: "kite", color: "rose" }, connectionId: "mock-a" },
      include: "all",
    });
    const writer = daemon.store.bots.get(run.botId);
    expect(writer?.name).toBe("Writer");
    expect(existsSync(writer?.workspacePath ?? "/nope")).toBe(true);
    expect(existsSync(botMemoryPath(dir, run.botId))).toBe(true);
    expect(run.trigger).toBe("handoff");
    await until(() => daemon.store.runs.get(run.id)?.status === "completed", "Writer's run");
  });

  test("refuses a hand-off with both targets, to itself, or from a bot that does not exist", async () => {
    expect(
      (
        await failure(
          ws.request("chat.handOff", {
            fromBotId: kivo.id,
            toBotId: researcher.id,
            newBot: { name: "X", avatar, connectionId: "mock-a" },
            include: "all",
          } as never),
        )
      ).code,
    ).toBe("invalid");
    expect(
      (
        await failure(
          ws.request("chat.handOff", { fromBotId: kivo.id, toBotId: kivo.id, include: "all" }),
        )
      ).code,
    ).toBe("invalid");
    expect(
      (
        await failure(
          ws.request("chat.handOff", { fromBotId: "missing", toBotId: kivo.id, include: "all" }),
        )
      ).code,
    ).toBe("not_found");
  });
});

describe("chat.export", () => {
  test("gives the chat or its last answer as Markdown", async () => {
    const all = await ws.request("chat.export", { botId: kivo.id, part: "all" });
    expect(all.markdown.startsWith("# Chat with Kivo\n")).toBe(true);
    expect(all.markdown).toContain("Plan the launch");
    const last = await ws.request("chat.export", { botId: kivo.id, part: "last_answer" });
    expect(last.markdown.length).toBeGreaterThan(1);
    expect(all.markdown).toContain(last.markdown.trim());
  });
});

describe("bots.snooze, bots.wake, bots.setPaused", () => {
  test("snooze and wake send bot.updated, and a past time is refused", async () => {
    const until = new Date(Date.now() + 3_600_000).toISOString();
    const snoozed = await ws.request("bots.snooze", { id: researcher.id, until });
    expect(snoozed.snoozedUntil).toBe(until);
    expect(events("bot.updated").at(-1)?.bot).toMatchObject({
      id: researcher.id,
      snoozedUntil: until,
    });
    const woken = await ws.request("bots.wake", { id: researcher.id });
    expect(woken.snoozedUntil).toBeNull();
    expect(
      (
        await failure(
          ws.request("bots.snooze", { id: researcher.id, until: "2020-01-01T00:00:00.000Z" }),
        )
      ).code,
    ).toBe("invalid");
  });

  test("a paused bot keeps its message queued until it is resumed", async () => {
    const paused = await ws.request("bots.setPaused", { id: kivo.id, paused: true });
    expect(paused.paused).toBe(true);
    const { item, run } = await ws.request("chat.send", {
      botId: kivo.id,
      text: "Later",
      clientId: "c-paused",
    });
    expect(item).toMatchObject({ queued: true });
    await Bun.sleep(100);
    expect(daemon.store.runs.get(run.id)?.status).toBe("queued");
    const resumed = await ws.request("bots.setPaused", { id: kivo.id, paused: false });
    expect(resumed.paused).toBe(false);
    expect(
      events("bot.updated")
        .filter((e) => e.bot.id === kivo.id)
        .at(-1)?.bot.paused,
    ).toBe(false);
    await until(() => daemon.store.runs.get(run.id)?.status === "completed", "the queued run");
  });
});

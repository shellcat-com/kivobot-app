import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bot } from "@kivobot/contracts";
import { FakeClock } from "@kivobot/core/clock";
import { handoffOf } from "@kivobot/core/handoff";
import { makeItem } from "@kivobot/core/runs";
import { sharesOf } from "@kivobot/core/shares";
import { createTeamBus, type TeamBus } from "@kivobot/core/team";
import { testRuntime } from "@kivobot/core/testing";
import { chatTools } from "./tools/chat";
import { memoryTools } from "./tools/memory";
import type { ToolContext, ToolGroup } from "./tools/types";

// chat_read (master plan 4.7 and 4.18) on a real runtime and a fake clock: refused without a
// grant, allowed with one, refused again when it ends. A grant covers one chat only.

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const avatar = { shape: "crane", color: "teal" } as const;
const HOUR = 3_600_000;

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "kivobot-chat-read-"));
  dirs.push(dir);
  const clock = new FakeClock("2026-11-23T09:00:00.000Z");
  const { runtime, store } = testRuntime({ clock });
  const shares = sharesOf(runtime);
  const handoff = handoffOf(runtime);
  runtime.start();
  shares.start();
  handoff.start();
  const bus = createTeamBus(runtime, { dataDir: dir });
  bus.start();
  const kivo = runtime.bots.create({ name: "Kivo", avatar, connectionId: "mock-a" });
  const researcher = runtime.bots.create({ name: "Researcher", avatar, connectionId: "mock-a" });
  const other = runtime.bots.create({ name: "Other", avatar, connectionId: "mock-a" });
  bus.memory.ensureBotFiles(kivo);
  bus.memory.ensureBotFiles(researcher);
  let at = clock.now();
  const say = (bot: Bot, kind: "user_message" | "bot_message", text: string) => {
    at += 1_000;
    const owner = { botId: bot.id, runId: null, sessionId: null };
    const item =
      kind === "user_message"
        ? makeItem(kind, owner, { text, queued: false }, at)
        : makeItem(kind, owner, { text, streaming: false }, at);
    store.items.insert(item);
  };
  say(kivo, "user_message", "What is the plan?");
  say(kivo, "bot_message", "Ship on Friday.");
  say(other, "user_message", "A secret of Other's chat");

  const ctxOf = (bot: Bot, scope: "bot" | "helper" = "bot"): ToolContext => ({
    token: { botId: bot.id, sessionId: "s1", scope },
    bot,
    run: null,
    signal: new AbortController().signal,
    holdMs: undefined,
    services: { runtime, tokens: { lookup: () => null }, bus: bus as TeamBus },
  });
  const call = (
    group: ToolGroup,
    name: string,
    args: Record<string, unknown>,
    ctx: ToolContext,
  ) => {
    const tool = group.tools.find((x) => x.name === name);
    if (!tool) throw new Error(`no tool ${name}`);
    return Promise.resolve(tool.run(tool.input.parse(args) as never, ctx));
  };
  const read = (reader: Bot, args: Record<string, unknown>) =>
    call(chatTools, "chat_read", args, ctxOf(reader));
  return {
    clock,
    runtime,
    store,
    bus,
    kivo,
    researcher,
    other,
    read,
    call,
    ctxOf,
    shares,
    handoff,
  };
}

describe("chat_read", () => {
  test("one tool, with a strict input, for the bot scope only", () => {
    expect(chatTools.tools.map((t) => t.name)).toEqual(["chat_read"]);
    expect(chatTools.scopes).toEqual(["bot"]);
    expect(chatTools.tools[0]?.input.safeParse({ bot: "Kivo", nope: 1 }).success).toBe(false);
  });

  test("is refused without a grant, allowed with one, and refused again after it runs out", async () => {
    const s = setup();
    const refused = await s.read(s.researcher, { bot: "Kivo" });
    expect(refused.isError).toBe(true);
    expect(refused.text).toContain("You may not read Kivo's chat.");
    expect(refused.text).not.toContain("Ship on Friday");

    s.handoff.service.handOff({
      fromBotId: s.kivo.id,
      toBotId: s.researcher.id,
      include: "last_answer",
    });
    const allowed = await s.read(s.researcher, { bot: "kivo", count: 10 });
    expect(allowed.isError).toBe(false);
    expect(allowed.text).toContain("Kivo's chat, oldest first.");
    expect(allowed.text).toContain("[2026-11-23 09:00] User: What is the plan?");
    expect(allowed.text).toContain("Kivo: Ship on Friday.");

    s.clock.advance(24 * HOUR);
    const late = await s.read(s.researcher, { bot: "Kivo" });
    expect(late.isError).toBe(true);
    expect(late.text).not.toContain("Ship on Friday");
  });

  test("is refused again once the user ends the grant", async () => {
    const s = setup();
    const grant = s.shares.service.grant(
      s.researcher.id,
      s.kivo.id,
      "mention",
      s.clock.now() + HOUR,
    );
    expect((await s.read(s.researcher, { bot: "Kivo" })).isError).toBe(false);
    s.shares.service.revoke(grant.id);
    const after = await s.read(s.researcher, { bot: "Kivo" });
    expect(after.isError).toBe(true);
    expect(after.text).not.toContain("Ship on Friday");
  });

  test("a grant covers one chat: not another bot's chat, not the other way, not the memory file", async () => {
    const s = setup();
    s.shares.service.grant(s.researcher.id, s.kivo.id, "handoff", s.clock.now() + HOUR);
    s.bus.memory.set("bot", s.kivo.id, "Kivo's private notes", { kind: "user" });

    const third = await s.read(s.researcher, { bot: "Other" });
    expect(third.isError).toBe(true);
    expect(third.text).not.toContain("secret");
    const back = await s.read(s.kivo, { bot: "Researcher" });
    expect(back.isError).toBe(true);

    // The page of Kivo's chat holds only Kivo's chat.
    const page = await s.read(s.researcher, { bot: "Kivo" });
    expect(page.text).not.toContain("secret");
    expect(page.text).not.toContain("private notes");
    // A point from another chat is refused.
    const otherItem = s.store.items.history(s.other.id, { limit: 5, mainChatOnly: true }).items[0];
    const crossed = await s.read(s.researcher, { bot: "Kivo", before: otherItem?.id ?? "x" });
    expect(crossed.isError).toBe(true);
    expect(crossed.text).not.toContain("secret");

    // memory_read reads only the caller's own file. It takes no bot to read.
    const memory = await s.call(memoryTools, "memory_read", { file: "bot" }, s.ctxOf(s.researcher));
    expect(memory.text).not.toContain("Kivo's private notes");
    const memoryRead = memoryTools.tools.find((t) => t.name === "memory_read");
    expect(memoryRead?.input.safeParse({ file: "bot", bot: "Kivo" }).success).toBe(false);
  });

  test("names an unknown bot, and refuses the bot's own chat", async () => {
    const s = setup();
    expect((await s.read(s.kivo, { bot: "Nobody" })).text).toBe('There is no bot called "Nobody".');
    expect((await s.read(s.kivo, { bot: "Kivo" })).text).toContain("your own chat");
  });
});

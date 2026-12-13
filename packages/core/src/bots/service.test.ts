import { describe, expect, test } from "bun:test";
import { testRuntime } from "../testing";
import { slugify, uniqueSlug } from "./slug";

const avatar = { shape: "fox", color: "amber" } as const;

describe("slugs", () => {
  test("make folder-safe names and stay unique", () => {
    expect(slugify("Code Reviewer")).toBe("code-reviewer");
    expect(slugify("Café Été!")).toBe("cafe-ete");
    expect(slugify("***")).toBe("bot");
    const taken = new Set(["kivo", "kivo-2"]);
    expect(uniqueSlug("Kivo", (s) => taken.has(s))).toBe("kivo-3");
  });
});

describe("bot service", () => {
  test("create sets the defaults, the workspace, and an audit entry", () => {
    const { runtime, store } = testRuntime();
    const bot = runtime.bots.create({
      name: " Kivo ",
      avatar,
      connectionId: "mock-a",
      isPrimary: true,
    });
    expect(bot).toMatchObject({
      name: "Kivo",
      slug: "kivo",
      isPrimary: true,
      canAskTeam: true,
      helpersAllowed: true,
      permissionMode: "ask",
      workspacePath: "/tmp/kivobot-test/workspaces/kivo",
      status: { state: "idle", unread: 0, needsYou: false },
    });
    expect(store.auditLog.list(1)[0]).toMatchObject({ action: "bot.created", botId: bot.id });
    const twin = runtime.bots.create({ name: "Kivo", avatar, connectionId: "mock-b" });
    expect(twin.slug).toBe("kivo-2");
    expect(() =>
      runtime.bots.create({ name: "Two", avatar, connectionId: "mock-a", isPrimary: true }),
    ).toThrow("already a primary bot");
  });

  test("create starts from the new-bot defaults in Settings (T35)", () => {
    const { runtime } = testRuntime();
    runtime.setSettings({
      newBotDefaults: {
        mode: "read_only",
        connectionId: "mock-a",
        model: "mock-fast",
        helpers: false,
      },
    });
    const a = runtime.bots.create({ name: "A", avatar, connectionId: "mock-a" });
    expect(a).toMatchObject({
      permissionMode: "read_only",
      model: "mock-fast",
      helpersAllowed: false,
    });
    // The default model belongs to the default provider only, and a named model wins.
    const b = runtime.bots.create({ name: "B", avatar, connectionId: "mock-b" });
    expect(b.model).toBeNull();
    const c = runtime.bots.create({
      name: "C",
      avatar,
      connectionId: "mock-a",
      model: "mock-slow",
    });
    expect(c.model).toBe("mock-slow");
    // Full auto is never a new bot's mode.
    runtime.setSettings({ newBotDefaults: { mode: "full_auto" } });
    expect(runtime.bots.create({ name: "D", avatar, connectionId: "mock-a" }).permissionMode).toBe(
      "ask",
    );
  });

  test("the primary bot's opening question is stored once, with no run", () => {
    const { runtime, store } = testRuntime();
    expect(runtime.bots.greetUser("Sam")).toBeNull();
    const kivo = runtime.bots.create({
      name: "Kivo",
      avatar,
      connectionId: "mock-a",
      isPrimary: true,
    });
    const greeted = runtime.bots.greetUser("Sam");
    const { items } = store.items.history(kivo.id, { limit: 10, mainChatOnly: true });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "bot_message", runId: null, streaming: false });
    expect(items[0]?.kind === "bot_message" ? items[0].text : "").toContain("Hi Sam, I'm Kivo.\n");
    expect(greeted?.status).toMatchObject({ preview: "Hi Sam, I'm Kivo.", unread: 1 });
    expect(store.runs.listRecent({ limit: 5 })).toEqual([]);
    // A chat that already has an item gets no second greeting.
    expect(runtime.bots.greetUser("Sam")).toBeNull();
    expect(store.items.history(kivo.id, { limit: 10, mainChatOnly: true }).items).toHaveLength(1);
  });

  test("create refuses a provider that is missing or not installed", () => {
    const { runtime } = testRuntime();
    expect(() => runtime.bots.create({ name: "A", avatar, connectionId: "nope" })).toThrow(
      "was not found",
    );
    expect(() => runtime.bots.create({ name: "A", avatar, connectionId: "mock-c" })).toThrow(
      "not installed",
    );
  });

  test("update changes the named fields only and refuses Full auto for now", () => {
    const { runtime, store } = testRuntime();
    const bot = runtime.bots.create({ name: "Kivo", avatar, connectionId: "mock-a" });
    const next = runtime.bots.update({
      id: bot.id,
      job: "Keep notes",
      permissionMode: "read_only",
    });
    expect(next).toMatchObject({ job: "Keep notes", permissionMode: "read_only", name: "Kivo" });
    expect(store.auditLog.list(1)[0]).toMatchObject({ action: "bot.mode_changed" });
    expect(() => runtime.bots.update({ id: bot.id, permissionMode: "full_auto" })).toThrow(
      "Full auto",
    );
    expect(runtime.bots.update({ id: bot.id, job: null }).job).toBeNull();
  });

  test("a new reply style is saved and refreshes the standing instructions (T52)", () => {
    const { runtime } = testRuntime();
    const bot = runtime.bots.create({ name: "Kivo", avatar, connectionId: "mock-a" });
    const changed: string[] = [];
    const original = runtime.orchestrator.instructionsChanged.bind(runtime.orchestrator);
    runtime.orchestrator.instructionsChanged = (id: string) => {
      changed.push(id);
      original(id);
    };
    expect(runtime.bots.update({ id: bot.id, replyStyle: "short" }).replyStyle).toBe("short");
    expect(changed).toEqual([bot.id]);
    // The same style again, or another field, changes nothing.
    runtime.bots.update({ id: bot.id, replyStyle: "short" });
    runtime.bots.update({ id: bot.id, job: "Keep notes" });
    expect(changed).toEqual([bot.id]);
  });

  test("reset and a new connection end the session and add a note", async () => {
    const { runtime, store } = testRuntime();
    runtime.start();
    const bot = runtime.bots.create({ name: "Kivo", avatar, connectionId: "mock-a" });
    const { run } = runtime.orchestrator.send({ botId: bot.id, text: "hi", clientId: "1" });
    await runtime.orchestrator.whenEnded(run.id);
    const first = store.runs.get(run.id)?.sessionId ?? "";
    await runtime.bots.resetConversation(bot.id);
    expect(store.sessions.get(first)?.endReason).toBe("reset");
    const changed = await runtime.bots.setConnection(bot.id, "mock-b");
    expect(changed).toMatchObject({ connectionId: "mock-b", model: null });
    const notes = store.items
      .history(bot.id, { limit: 50, mainChatOnly: true })
      .items.filter((i) => i.kind === "note")
      .map((i) => (i as { note: string }).note);
    expect(notes).toEqual(["conversation_reset", "engine_changed"]);
    const next = runtime.orchestrator.send({ botId: bot.id, text: "hi", clientId: "2" });
    await runtime.orchestrator.whenEnded(next.run.id);
    expect(store.runs.get(next.run.id)?.sessionId).not.toBe(first);
  });

  test("delete removes the bot and its chat", async () => {
    const { runtime, store } = testRuntime();
    runtime.start();
    const bot = runtime.bots.create({ name: "Kivo", avatar, connectionId: "mock-a" });
    const { run } = runtime.orchestrator.send({ botId: bot.id, text: "hi", clientId: "1" });
    await runtime.orchestrator.whenEnded(run.id);
    await runtime.bots.delete(bot.id);
    expect(store.bots.get(bot.id)).toBeNull();
    expect(store.runs.get(run.id)).toBeNull();
    expect(store.auditLog.list(1)[0]).toMatchObject({ action: "bot.deleted" });
  });

  test("markRead clears unread, and read false marks it unread", async () => {
    const { runtime, store } = testRuntime();
    runtime.start();
    const bot = runtime.bots.create({ name: "Kivo", avatar, connectionId: "mock-a" });
    const { run } = runtime.orchestrator.send({ botId: bot.id, text: "hi", clientId: "1" });
    await runtime.orchestrator.whenEnded(run.id);
    expect(store.bots.get(bot.id)?.status.unread).toBe(1);
    runtime.bots.markRead(bot.id);
    expect(store.bots.get(bot.id)?.status.unread).toBe(0);
    runtime.bots.markRead(bot.id, false);
    expect(store.bots.get(bot.id)?.status.unread).toBe(1);
  });
});

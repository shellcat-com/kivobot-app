import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { configFromEnv } from "../config";
import { type Daemon, startDaemon } from "../server";
import { RpcError_, signIn, TestClient } from "../testing/ws-client";

// templates.list and bots.createFromTemplate over the socket, on the dev mock engines
// (master plan J19, without the browser).

describe("templates over the socket", () => {
  let dir: string;
  let daemon: Daemon;
  let c: TestClient;

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), "kivobotd-templates-"));
    const config = configFromEnv({
      KIVOBOT_DEV: "1",
      KIVOBOT_PORT: "0",
      KIVOBOT_DATA_DIR: dir,
      KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
      KIVOBOT_WEB_DIR: join(dir, "no-web"),
    });
    daemon = await startDaemon(config, { connectionCatalog: [] });
    c = await TestClient.connect(daemon.origin, await signIn(daemon.launchUrl()));
    const snap = await c.request("app.snapshot", {});
    await c.request("app.subscribe", { sinceSeq: snap.lastSeq });
  });
  afterAll(async () => {
    c.close();
    await daemon.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  test("templates.list returns the ten templates", async () => {
    const { templates } = await c.request("templates.list", {});
    expect(templates.map((t) => t.id)).toEqual([
      "developer",
      "code-reviewer",
      "researcher",
      "writer",
      "project-manager",
      "morning-brief",
      "marketing-planner",
      "study-coach",
      "file-organizer",
      "repo-watcher",
    ]);
  });

  test("J19: Researcher is created and speaks first, with no run", async () => {
    const before = c.events.length;
    const bot = await c.request("bots.createFromTemplate", {
      templateId: "researcher",
      connectionId: "mock-a",
    });
    expect(bot).toMatchObject({ name: "Researcher", templateId: "researcher" });
    expect(bot.job).toContain("Research a topic");
    expect(bot.instructions?.split("\n").length).toBeGreaterThanOrEqual(5);

    const { items } = await c.request("chat.history", { botId: bot.id, limit: 50 });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: "bot_message", streaming: false });
    expect(items[0]?.kind === "bot_message" && items[0].text).toStartWith("Hi, I'm Researcher.");

    // The page hears about the bot and the message as stored events.
    await c.until(() => c.events.some((e) => e.e.type === "item.added"));
    const types = c.events.slice(before).map((e) => e.e.type);
    expect(types).toContain("bot.updated");
    expect(types).toContain("item.added");
    expect(types).not.toContain("run.updated");

    // Starter memory is on disk and in the Memory tab's call.
    const memory = await c.request("memory.get", { scope: "bot", botId: bot.id });
    expect(memory.content).toContain("# Rules");
    expect(memory.content).toContain("Give a link for every claim");
    expect(readFileSync(join(dir, "bots", bot.id, "MEMORY.md"), "utf8")).toBe(memory.content);
    expect(existsSync(bot.workspacePath)).toBe(true);

    // The bot answers like any other bot.
    const sent = await c.request("chat.send", {
      botId: bot.id,
      text: "Compare two ways to store notes.",
      clientId: "t17-first",
    });
    await c.until(
      () =>
        c.events.some(
          (e) =>
            e.e.type === "run.updated" &&
            e.e.run.id === sent.run.id &&
            e.e.run.status === "completed",
        ),
      10_000,
    );
  });

  test("a bot from a template can be renamed and given a name, an avatar, and a model", async () => {
    const bot = await c.request("bots.createFromTemplate", {
      templateId: "morning-brief",
      connectionId: "mock-a",
      name: "Dawn",
      avatar: { shape: "kite", color: "rose" },
      model: "mock-a-deep",
    });
    expect(bot).toMatchObject({
      name: "Dawn",
      avatar: { shape: "kite", color: "rose" },
      model: "mock-a-deep",
      templateId: "morning-brief",
    });
    const renamed = await c.request("bots.update", { id: bot.id, name: "Sunrise" });
    expect(renamed.name).toBe("Sunrise");
  });

  test("refusals: unknown template, missing provider, name too long", async () => {
    const fail = (p: Parameters<typeof c.request<"bots.createFromTemplate">>[1]) =>
      c.request("bots.createFromTemplate", p).then(
        () => null,
        (e: unknown) => (e instanceof RpcError_ ? e.error.code : String(e)),
      );
    expect(await fail({ templateId: "nope", connectionId: "mock-a" })).toBe("not_found");
    expect(await fail({ templateId: "writer", connectionId: "nope" })).toBe("not_found");
    expect(await fail({ templateId: "writer", connectionId: "mock-c" })).toBe("engine_unavailable");
    expect(await fail({ templateId: "writer", connectionId: "mock-a", name: "x".repeat(41) })).toBe(
      "invalid",
    );
  });
});

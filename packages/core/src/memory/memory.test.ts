import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LIMITS } from "@kivobot/contracts";
import { botMemoryPath, userMemoryPath } from "../prompt";
import { harness } from "../runs/test-harness";
import { MEMORY_WRITE_LIMIT, MemoryLimitError, MemoryService } from ".";

// Master plan 4.8.

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "kivobot-memory-"));
  dirs.push(dir);
  const h = harness();
  const memory = new MemoryService({
    dataDir: dir,
    store: h.store,
    hub: h.runtime.hub,
    clock: h.clock,
    settings: () => h.runtime.settings(),
  });
  return { h, memory, dir };
}

describe("memory files", () => {
  test("starter files: USER.md and each bot's MEMORY.md with the four headings", () => {
    const { h, memory, dir } = setup();
    memory.ensureStarterFiles();
    expect(readFileSync(userMemoryPath(dir), "utf8")).toContain("Time zone: UTC");
    expect(readFileSync(botMemoryPath(dir, h.bot.id), "utf8")).toBe(
      "# Job\n\n# Rules\n\n# Preferences\n\n# Work log\n",
    );
    expect((statSync(userMemoryPath(dir)).mode & 0o777).toString(8)).toBe("600");
    // A file that exists is left alone.
    memory.set("user", null, "# Mine\n", { kind: "user" });
    memory.ensureStarterFiles();
    expect(memory.get("user", null).content).toBe("# Mine\n");
  });

  test("get reads a missing file as empty, set writes it and emits memory.updated", () => {
    const { h, memory } = setup();
    expect(memory.get("bot", h.bot.id)).toMatchObject({ content: "", updatedAt: null });
    const { updatedAt } = memory.set("bot", h.bot.id, "# Job\nResearch\n", { kind: "user" });
    expect(memory.get("bot", h.bot.id)).toMatchObject({ content: "# Job\nResearch\n", updatedAt });
    expect(h.events.at(-1)).toEqual({ type: "memory.updated", scope: "bot", botId: h.bot.id });
    memory.set("user", null, "Name: Sam\n", { kind: "user" });
    expect(h.events.at(-1)).toEqual({ type: "memory.updated", scope: "user", botId: null });
  });

  test("append adds a line at the end", () => {
    const { h, memory } = setup();
    memory.set("bot", h.bot.id, "# Work log\n- one\n", { kind: "bot", botId: h.bot.id });
    memory.append("bot", h.bot.id, "- two", { kind: "bot", botId: h.bot.id });
    expect(memory.get("bot", h.bot.id).content).toBe("# Work log\n- one\n- two\n");
  });

  test(`a write over ${MEMORY_WRITE_LIMIT} characters is refused with a message the bot can act on`, () => {
    const { h, memory } = setup();
    expect(MEMORY_WRITE_LIMIT).toBe(LIMITS.memoryContent);
    memory.set("bot", h.bot.id, "keep\n", { kind: "bot", botId: h.bot.id });
    let error: unknown = null;
    try {
      memory.set("bot", h.bot.id, "x".repeat(MEMORY_WRITE_LIMIT + 1), {
        kind: "bot",
        botId: h.bot.id,
      });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(MemoryLimitError);
    expect((error as Error).message).toContain("The limit is 32,768");
    expect((error as Error).message).toContain("Shorten it");
    expect(memory.get("bot", h.bot.id).content).toBe("keep\n");
    expect(() =>
      memory.append("bot", h.bot.id, "y".repeat(MEMORY_WRITE_LIMIT), {
        kind: "bot",
        botId: h.bot.id,
      }),
    ).toThrow(MemoryLimitError);
  });

  test("a bot cannot write another bot's file", () => {
    const { h, memory } = setup();
    const other = h.newBot("Scout");
    expect(() => memory.set("bot", other.id, "x", { kind: "bot", botId: h.bot.id })).toThrow(
      "only its own memory file",
    );
  });

  test("changes made outside a session reach the bot's next turn once", () => {
    const { h, memory } = setup();
    const scout = h.newBot("Scout");
    const run = (botId: string) => ({ ...h.run(h.send("x", { botId }).run.id) });

    // The user edits Kivo's file: only Kivo hears.
    memory.set("bot", h.bot.id, "# Job\n", { kind: "user" });
    // Kivo edits its own file: nobody hears.
    memory.set("bot", h.bot.id, "# Job\nmore\n", { kind: "bot", botId: h.bot.id });
    // Scout edits USER.md: Kivo hears, Scout does not.
    memory.set("user", null, "Name: Sam\n", { kind: "bot", botId: scout.id });

    const kivo = memory.contextProvider(run(h.bot.id), h.bot, h.clock.now());
    expect(kivo).toEqual({
      memoryChanges: [
        { scope: "bot", by: "the user, in the Memory tab" },
        { scope: "user", by: "Scout" },
      ],
    });
    expect(memory.contextProvider(run(h.bot.id), h.bot, h.clock.now())).toBeNull();
    expect(memory.contextProvider(run(scout.id), scout, h.clock.now())).toBeNull();
  });

  test("the user's name from Settings is written into USER.md", () => {
    const { h, memory } = setup();
    memory.ensureStarterFiles();
    expect(memory.get("user", null).content).toContain("Name: \nTime zone: UTC");

    // The first name fills the empty line, and no bot is told the file changed.
    memory.setUserName("", "Sam");
    expect(memory.get("user", null).content).toBe(
      "# About the user\n\nName: Sam\nTime zone: UTC\n\n# Preferences\n",
    );
    expect(memory.takeChanges(h.bot.id)).toEqual([]);

    // A new name replaces the old one, and bots hear about it.
    memory.setUserName("Sam", "Samira");
    expect(memory.get("user", null).content).toContain("Name: Samira\n");
    expect(memory.takeChanges(h.bot.id)).toEqual([{ scope: "user", by: "the user, in Settings" }]);

    // A line someone rewrote by hand is kept.
    memory.set("user", null, "# About the user\n\nName: Dr. S\n", { kind: "user" });
    memory.setUserName("Samira", "Sam");
    expect(memory.get("user", null).content).toBe("# About the user\n\nName: Dr. S\n");
  });

  test("setUserName writes a starter USER.md when there is none", () => {
    const { memory } = setup();
    memory.setUserName("", "Sam");
    expect(memory.get("user", null).content).toContain("Name: Sam\nTime zone: UTC");
  });

  test("ensureBotFiles makes the home folder and the workspace", () => {
    const { h, memory, dir } = setup();
    memory.ensureBotFiles(h.bot);
    expect(existsSync(botMemoryPath(dir, h.bot.id))).toBe(true);
    expect(existsSync(h.bot.workspacePath)).toBe(true);
  });
});

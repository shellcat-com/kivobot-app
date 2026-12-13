import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bot } from "@kivobot/contracts";
import { attachSkills } from "@kivobot/core/skills";
import type { TeamBus } from "@kivobot/core/team";
import { testRuntime } from "@kivobot/core/testing";
import { skillTools } from "./tools/skills";
import type { ToolContext } from "./tools/types";

// skill_read (M2, T43): a bot reads only the skills switched on for it now, and a skill's
// own files only by the names the skill lists.

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function setup() {
  const dir = mkdtempSync(join(tmpdir(), "kivobot-skill-tools-"));
  dirs.push(dir);
  const { runtime } = testRuntime();
  const skills = attachSkills(runtime, join(dir, "skills"));
  const bot = runtime.bots.create({
    name: "Kivo",
    avatar: { shape: "crane", color: "teal" },
    connectionId: "mock-a",
  });
  function ctxOf(b: Bot): ToolContext {
    return {
      token: { botId: b.id, sessionId: "s1", scope: "bot" },
      // The bot as the session saw it when it started: the tool must read the current one.
      bot: b,
      run: null,
      signal: new AbortController().signal,
      holdMs: undefined,
      services: { runtime, tokens: { lookup: () => null }, bus: {} as TeamBus },
    };
  }
  async function read(args: Record<string, unknown>, b: Bot = bot) {
    const tool = skillTools.tools[0];
    if (!tool) throw new Error("no tool");
    return tool.run(tool.input.parse(args) as never, ctxOf(b));
  }
  return { runtime, skills, bot, read };
}

describe("skill_read", () => {
  test("one tool with a strict input", () => {
    expect(skillTools.tools.map((t) => t.name)).toEqual(["skill_read"]);
    expect(skillTools.tools[0]?.input.safeParse({ id: "x", extra: 1 }).success).toBe(false);
  });

  test("refuses a skill that is not switched on, and lists the bot's skills", async () => {
    const { read } = setup();
    const out = await read({ id: "small-steps" });
    expect(out.isError).toBe(true);
    expect(out.text).toContain('You may not read the skill "small-steps"');
    expect(out.text).toContain("You have no skills switched on");
  });

  test("reads a skill switched on after the session started, and stops when it is switched off", async () => {
    const { runtime, bot, read } = setup();
    runtime.bots.update({ id: bot.id, skills: ["small-steps"] });
    const out = await read({ id: "small-steps" }, bot);
    expect(out.isError).toBe(false);
    expect(out.text).toContain('Skill "Small steps" (small-steps)');
    expect(out.text).toContain("Split the work into steps");
    const other = await read({ id: "plain-edit" }, bot);
    expect(other.isError).toBe(true);
    expect(other.text).toContain("Your skills: small-steps (Small steps).");
    runtime.bots.update({ id: bot.id, skills: [] });
    expect((await read({ id: "small-steps" }, bot)).isError).toBe(true);
  });

  test("reads a skill's own file by the name it lists, and nothing outside the folder", async () => {
    const { runtime, skills, bot, read } = setup();
    const b64 = (t: string) => Buffer.from(t).toString("base64");
    skills.import([
      { path: "brief/SKILL.md", base64: b64("# Brief\nWrite a brief.\n\nUse template.md.") },
      { path: "brief/template.md", base64: b64("Goal:\nAudience:") },
    ]);
    runtime.bots.update({ id: bot.id, skills: ["brief"] });
    const main = await read({ id: "brief" });
    expect(main.text).toContain(
      "Other files of this skill (read one with skill_read and file): template.md.",
    );
    const file = await read({ id: "brief", file: "template.md" });
    expect(file).toEqual({
      text: 'File "template.md" of the skill "Brief":\n\nGoal:\nAudience:',
      isError: false,
    });
    const outside = await read({ id: "brief", file: "../small-steps/SKILL.md" });
    expect(outside.isError).toBe(true);
    expect(outside.text).toContain('has no file "../small-steps/SKILL.md"');
  });

  test("a long skill and a long file come in parts under 8,000 characters, read on with offset", async () => {
    const { runtime, skills, bot, read } = setup();
    const b64 = (t: string) => Buffer.from(t).toString("base64");
    const steps = Array.from({ length: 2_500 }, (_, i) => `step${i}`).join(" ");
    const notes = Array.from({ length: 2_500 }, (_, i) => `note${i}`).join(" ");
    skills.import([
      { path: "long/SKILL.md", base64: b64(`# Long\nA long skill.\n\n${steps}`) },
      { path: "long/notes.md", base64: b64(notes) },
    ]);
    runtime.bots.update({ id: bot.id, skills: ["long"] });

    async function whole(args: Record<string, unknown>): Promise<string> {
      let offset = 0;
      let seen = "";
      for (let i = 0; i < 10; i++) {
        const out = await read({ ...args, offset });
        expect(out.isError).toBe(false);
        expect(out.text.length).toBeLessThanOrEqual(8_000);
        const [, ...rest] = out.text.split("\n\n");
        const more =
          /\[[\d,]+ more characters; call skill_read again with the same arguments and offset (\d+)\.\]$/.exec(
            out.text,
          );
        const body = rest.join("\n\n");
        seen += more ? body.slice(0, body.lastIndexOf("\n\n[")) : body;
        if (!more) break;
        expect(out.text).toContain(`Characters ${offset.toLocaleString("en-US")} to `);
        offset = Number(more[1]);
      }
      return seen;
    }

    const file = await whole({ id: "long", file: "notes.md" });
    expect(file).toBe(notes);
    const main = await whole({ id: "long" });
    expect(main).toContain("step0 step1 ");
    expect(main).toContain(" step2499");
    // Every piece of SKILL.md names the skill's other files.
    const first = await read({ id: "long" });
    expect(first.text).toContain("Other files of this skill");
    expect(first.text).toMatch(/and offset 6500\.\]$/);
    // A short skill reads as before, with no offset line.
    runtime.bots.update({ id: bot.id, skills: ["small-steps"] });
    expect((await read({ id: "small-steps" })).text).not.toContain("offset");
  });
});

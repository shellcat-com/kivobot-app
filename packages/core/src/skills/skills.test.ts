import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SKILL_LIMITS } from "@kivobot/contracts";
import { ScriptedAdapter } from "../runs/scripted-engine";
import { harness } from "../runs/test-harness";
import { testRuntime } from "../testing";
import { attachSkills, skillsOf, skillsSection } from "./index";
import { SkillLibrary } from "./library";
import { formatSkillMarkdown, parseSkillMarkdown, skillIdFrom } from "./parse";
import { STARTER_SKILLS } from "./starter";

// Skills (M2, T43): SKILL.md parsing and its limits, the folder library, the starter skills,
// and the Skills section of a bot's instructions.

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kivobot-skills-"));
  dirs.push(dir);
  return dir;
}
const b64 = (text: string | Uint8Array) => Buffer.from(text).toString("base64");

describe("SKILL.md", () => {
  test("reads the header form", () => {
    const parsed = parseSkillMarkdown(
      '---\nname: "Small steps"\ndescription: One change at a time.\nother: ignored\n---\n\n1. Do it.\n',
    );
    expect(parsed).toEqual({
      name: "Small steps",
      description: "One change at a time.",
      instructions: "1. Do it.",
    });
  });

  test("reads the heading form, and Windows line ends", () => {
    const parsed = parseSkillMarkdown(
      "﻿# Plain edit\r\nCut words that add nothing.\r\n\r\n- Short.\r\n",
    );
    expect(parsed).toEqual({
      name: "Plain edit",
      description: "Cut words that add nothing.",
      instructions: "- Short.",
    });
  });

  test("refuses a file with no name, no description, or a name that is too long", () => {
    expect(() => parseSkillMarkdown("Just some text.")).toThrow(/needs a name/);
    expect(() => parseSkillMarkdown("---\nname: X\n---\nbody")).toThrow(/description/);
    expect(() => parseSkillMarkdown(`# ${"x".repeat(61)}\nA line.`)).toThrow(/at most 60/);
  });

  test("refuses a SKILL.md over 50 KB, and takes one of exactly 50 KB", () => {
    const head = "---\nname: Big\ndescription: Big one.\n---\n";
    const fits = head + "x".repeat(SKILL_LIMITS.fileBytes - head.length);
    expect(parseSkillMarkdown(fits).name).toBe("Big");
    expect(() => parseSkillMarkdown(`${fits}x`)).toThrow(/larger than 50 KB/);
  });

  test("what KivoBot writes reads back the same", () => {
    const skill = {
      name: "Review",
      description: "Bugs first.",
      instructions: "Read it all.\n\nThen comment.",
    };
    expect(parseSkillMarkdown(formatSkillMarkdown(skill))).toEqual(skill);
  });

  test("ids are safe folder names", () => {
    expect(skillIdFrom("Small steps!")).toBe("small-steps");
    expect(skillIdFrom("Café  Notes ")).toBe("cafe-notes");
    expect(skillIdFrom("../../etc")).toBe("etc");
    expect(skillIdFrom("!!!")).toBe("skill");
  });
});

describe("the library", () => {
  test("writes, lists, reads, and deletes skills; a new one with a taken id gets -2", () => {
    const lib = new SkillLibrary(join(tempDir(), "skills"));
    expect(lib.list()).toEqual([]);
    const a = lib.save({ name: "Small steps", description: "One at a time.", instructions: "Go." });
    const b = lib.save({ name: "Small steps!", description: "Again.", instructions: "Go." });
    expect([a.id, b.id]).toEqual(["small-steps", "small-steps-2"]);
    expect(a.source).toBe("user");
    expect(lib.list().map((s) => s.id)).toEqual(["small-steps", "small-steps-2"]);
    expect(lib.get("small-steps")?.instructions).toBe("Go.");
    lib.save({
      id: "small-steps",
      name: "Small steps",
      description: "Edited.",
      instructions: "New.",
    });
    expect(lib.get("small-steps")?.skill.description).toBe("Edited.");
    lib.delete("small-steps-2");
    expect(lib.has("small-steps-2")).toBe(false);
    expect(() => lib.delete("small-steps-2")).toThrow(/not found/);
    expect(() => lib.save({ id: "nope", name: "N", description: "N.", instructions: "" })).toThrow(
      /not found/,
    );
  });

  test("imports one Markdown file as SKILL.md", () => {
    const lib = new SkillLibrary(join(tempDir(), "skills"));
    const skill = lib.import([
      { path: "notes.md", base64: b64("# Meeting notes\nTurn notes into actions.\n\nBody.") },
    ]);
    expect(skill).toMatchObject({ id: "meeting-notes", name: "Meeting notes", files: [] });
  });

  test("imports a folder: SKILL.md and its files, hidden files left out", () => {
    const lib = new SkillLibrary(join(tempDir(), "skills"));
    const skill = lib.import([
      {
        path: "brief/SKILL.md",
        base64: b64("---\nname: Brief\ndescription: A brief.\n---\nUse the template."),
      },
      { path: "brief/template.md", base64: b64("# Template") },
      { path: "brief/examples/one.txt", base64: b64("one") },
      { path: "brief/.DS_Store", base64: b64("junk") },
    ]);
    expect(skill.id).toBe("brief");
    expect(skill.files).toEqual(["examples/one.txt", "template.md"]);
    expect(lib.readFile("brief", "template.md")).toBe("# Template");
    expect(() => lib.readFile("brief", "../SKILL.md")).toThrow(/has no file/);
    expect(() => lib.readFile("brief", "missing.md")).toThrow(
      /Its files: examples\/one.txt, template.md/,
    );
  });

  test("refuses an import with no SKILL.md, a path that leaves the folder, too many files, or too many bytes", () => {
    const lib = new SkillLibrary(join(tempDir(), "skills"));
    const head = b64("# A\nB.");
    expect(() =>
      lib.import([
        { path: "a/one.txt", base64: head },
        { path: "a/two.txt", base64: head },
      ]),
    ).toThrow(/needs a SKILL.md/);
    expect(() => lib.import([{ path: "../SKILL.md", base64: head }])).toThrow(/not a path inside/);
    const many = Array.from({ length: SKILL_LIMITS.files + 1 }, (_, i) => ({
      path: `f${i}.txt`,
      base64: head,
    }));
    expect(() => lib.import([{ path: "SKILL.md", base64: head }, ...many])).toThrow(
      /at most 20 files/,
    );
    const big = b64(new Uint8Array(SKILL_LIMITS.folderBytes));
    expect(() =>
      lib.import([
        { path: "SKILL.md", base64: head },
        { path: "big.bin", base64: big },
      ]),
    ).toThrow(/at most 512 KB/);
    const huge = b64(`# A\nB.\n${"x".repeat(SKILL_LIMITS.fileBytes)}`);
    expect(() => lib.import([{ path: "SKILL.md", base64: huge }])).toThrow(/larger than 50 KB/);
    // Nothing half-written is left behind.
    expect(lib.list()).toEqual([]);
  });

  test("refuses paths that are the same file on this Mac, and a second SKILL.md", () => {
    const lib = new SkillLibrary(join(tempDir(), "skills"));
    const head = b64("# A\nB.");
    expect(() =>
      lib.import([
        { path: "x/SKILL.md", base64: head },
        { path: "x/Skill.md", base64: head },
      ]),
    ).toThrow(/would be the same file on this Mac/);
    expect(() =>
      lib.import([
        { path: "SKILL.md", base64: head },
        { path: "a.txt", base64: head },
        { path: "A.txt", base64: head },
      ]),
    ).toThrow(/"a.txt" and "A.txt" would be the same file/);
    // NFC and NFD spellings of "é" are one name on this Mac.
    expect(() =>
      lib.import([
        { path: "SKILL.md", base64: head },
        { path: "caf\u00e9.md", base64: head },
        { path: "cafe\u0301.md", base64: head },
      ]),
    ).toThrow(/would be the same file/);
    expect(() =>
      lib.import([
        { path: "SKILL.md", base64: head },
        { path: "more/skill.md", base64: head },
      ]),
    ).toThrow(/a second SKILL.md inside the skill/);
    expect(() =>
      lib.import([
        { path: "SKILL.md", base64: head },
        { path: "notes", base64: head },
        { path: "Notes/one.txt", base64: head },
      ]),
    ).toThrow(/a file and a folder at once/);
    expect(lib.list()).toEqual([]);
  });

  test("a write that fails leaves nothing behind", () => {
    const dir = join(tempDir(), "skills");
    const lib = new SkillLibrary(dir);
    const head = b64("# A\nB.");
    // A name longer than the disk allows makes the write itself fail.
    expect(() =>
      lib.import([
        { path: "SKILL.md", base64: head },
        { path: `${"x".repeat(300)}.txt`, base64: head },
      ]),
    ).toThrow();
    expect(readdirSync(dir)).toEqual([]);
  });

  test("at start, staging folders and temporary files are swept", () => {
    const dir = join(tempDir(), "skills");
    const lib = new SkillLibrary(dir);
    lib.save({ name: "Keep", description: "Kept.", instructions: "" });
    mkdirSync(join(dir, ".import-half-1"), { recursive: true });
    writeFileSync(join(dir, ".import-half-1", "SKILL.md"), "# Half");
    writeFileSync(join(dir, "keep", "SKILL.md.tmp-123"), "x");
    writeFileSync(join(dir, ".seeded.json.tmp-9"), "x");
    expect(lib.sweep()).toBe(3);
    expect(readdirSync(dir).sort()).toEqual(["keep"]);
    expect(readdirSync(join(dir, "keep"))).toEqual(["SKILL.md"]);
  });

  test("a linked skill folder is not followed", () => {
    const dir = join(tempDir(), "skills");
    const lib = new SkillLibrary(dir);
    const elsewhere = join(tempDir(), "elsewhere");
    mkdirSync(elsewhere);
    writeFileSync(join(elsewhere, "SKILL.md"), "# Elsewhere\nNot in the library.");
    mkdirSync(dir, { recursive: true });
    symlinkSync(elsewhere, join(dir, "linked"));
    expect(lib.has("linked")).toBe(false);
    expect(() => lib.get("linked")).toThrow(/a link, not a plain folder/);
    expect(lib.list()).toEqual([]);
  });

  test("a binary file is never read as text, and a linked SKILL.md is not followed", () => {
    const dir = join(tempDir(), "skills");
    const lib = new SkillLibrary(dir);
    lib.import([
      { path: "pics/SKILL.md", base64: b64("# Pics\nPictures.") },
      { path: "pics/logo.png", base64: b64(new Uint8Array([0x89, 0x50, 0x00, 0x01])) },
    ]);
    expect(() => lib.readFile("pics", "logo.png")).toThrow(/not a text file/);
    const outside = join(tempDir(), "secret.md");
    writeFileSync(outside, "# Secret\nDo not read.");
    mkdirSync(join(dir, "linked"));
    symlinkSync(outside, join(dir, "linked", "SKILL.md"));
    expect(() => lib.get("linked")).toThrow(/not a plain file/);
    expect(lib.list().map((s) => s.id)).toEqual(["pics"]);
  });

  test("a broken SKILL.md is left out of the list, the others still show", () => {
    const dir = join(tempDir(), "skills");
    const lib = new SkillLibrary(dir);
    lib.save({ name: "Good", description: "Fine.", instructions: "" });
    mkdirSync(join(dir, "bad"));
    writeFileSync(join(dir, "bad", "SKILL.md"), "no name here");
    expect(lib.list().map((s) => s.id)).toEqual(["good"]);
  });

  test("the starter skills are written once; a deleted one stays deleted; an edited one is the user's", () => {
    const dir = join(tempDir(), "skills");
    const lib = new SkillLibrary(dir);
    expect(lib.seed()).toHaveLength(STARTER_SKILLS.length);
    expect(lib.list().every((s) => s.source === "starter")).toBe(true);
    lib.delete("small-steps");
    expect(lib.seed()).toEqual([]);
    expect(lib.has("small-steps")).toBe(false);
    const starter = STARTER_SKILLS.find((s) => s.id === "plain-edit");
    lib.save({
      ...(starter ?? { name: "x", description: "x", instructions: "" }),
      id: "plain-edit",
      instructions: "Mine.",
    });
    expect(lib.get("plain-edit")?.skill.source).toBe("user");
    expect(JSON.parse(readFileSync(join(dir, ".seeded.json"), "utf8"))).toHaveLength(
      STARTER_SKILLS.length,
    );
  });

  test("ten starter skills, each under the limits, each named by a template", async () => {
    const { listTemplates } = await import("../templates");
    expect(STARTER_SKILLS).toHaveLength(10);
    const ids = new Set(STARTER_SKILLS.map((s) => s.id));
    for (const starter of STARTER_SKILLS) {
      const text = formatSkillMarkdown(starter);
      expect(parseSkillMarkdown(text).name).toBe(starter.name);
    }
    const named = listTemplates().flatMap((t) => t.skills ?? []);
    expect(new Set(named)).toEqual(ids);
  });
});

describe("skills on a runtime", () => {
  test("the Skills section lists only the bot's skills that exist, and delete turns a skill off", () => {
    const { runtime, store } = testRuntime();
    const dir = join(tempDir(), "skills");
    const skills = attachSkills(runtime, dir);
    expect(skillsOf(runtime)).toBe(skills);
    const bot = runtime.bots.create({
      name: "Kivo",
      avatar: { shape: "crane", color: "teal" },
      connectionId: "mock-a",
    });
    expect(skills.allowedFor(bot)).toEqual([]);
    expect(skillsSection([])).toBeNull();

    const on = runtime.bots.update({
      id: bot.id,
      skills: skills.checkBotSkills(["small-steps", "plain-edit", "small-steps"]),
    });
    expect(on.skills).toEqual(["small-steps", "plain-edit"]);
    const section = skillsSection(skills.allowedFor(on))?.join("\n") ?? "";
    expect(section).toContain("- small-steps: Small steps.");
    expect(section).toContain("- plain-edit: Plain edit.");
    expect(section).not.toContain("review-checklist");
    // A stale id is dropped, so it never blocks a change to the others.
    expect(skills.checkBotSkills(["nope", "small-steps"])).toEqual(["small-steps"]);

    skills.delete("plain-edit");
    expect(store.bots.get(bot.id)?.skills).toEqual(["small-steps"]);
    expect(existsSync(join(dir, "plain-edit"))).toBe(false);
    skills.stop();
    expect(skillsOf(runtime)).toBeNull();
  });
});

describe("instructions", () => {
  test("a bot's session gets the Skills section only for its own skills", async () => {
    const h = harness();
    const skills = attachSkills(h.runtime, join(tempDir(), "skills"));
    const other = h.newBot("Other", "mock-a");
    h.runtime.bots.update({ id: h.bot.id, skills: ["review-checklist"] });
    h.send("Hi");
    h.send("Hi", { botId: other.id });
    await h.until(() => h.engine.sessions.length === 2, "two sessions");
    const of = (id: string) =>
      h.engine.sessions.find((s) => s.ctx.botId === id)?.ctx.instructions ?? "";
    expect(of(h.bot.id)).toContain("\nSkills\n");
    expect(of(h.bot.id)).toContain("- review-checklist: Review checklist.");
    expect(of(h.bot.id)).toContain("skill_read");
    expect(of(other.id)).not.toContain("Skills");
    skills.stop();
    await h.runtime.stop();
  });
});

describe("instructions that follow changes", () => {
  test("switching a skill on, or changing one, gives the bot's next turn new instructions", async () => {
    const h = harness();
    const skills = attachSkills(h.runtime, join(tempDir(), "skills"));
    h.runtime.bots.update({ id: h.bot.id, skills: ["small-steps"] });
    const instructions = () => h.engine.sessions.at(-1)?.ctx.instructions ?? "";
    const turn = async (n: number) => {
      h.send(`Hi ${n}`);
      await h.until(() => h.engine.sessions.at(-1)?.inTurn === true, `turn ${n}`);
      h.engine.last().end();
      await h.until(() => !h.runtime.orchestrator.isActive(h.bot.id), `turn ${n} to end`);
    };
    await turn(1);
    expect(h.engine.sessions).toHaveLength(1);
    expect(instructions()).toContain("- small-steps: Small steps.");

    // The list changes: the idle session closes, and the next turn opens one.
    h.runtime.bots.update({ id: h.bot.id, skills: ["small-steps", "plain-edit"] });
    await h.until(() => h.engine.sessions[0]?.disposed === true, "the old session to close");
    await turn(2);
    expect(h.engine.sessions).toHaveLength(2);
    expect(instructions()).toContain("- plain-edit: Plain edit.");

    // A skill's description changes: bots that use it get it on their next turn.
    skills.save({
      id: "plain-edit",
      name: "Plain edit",
      description: "Edit for a tired reader.",
      instructions: "Cut.",
    });
    await turn(3);
    expect(h.engine.sessions).toHaveLength(3);
    expect(instructions()).toContain("- plain-edit: Plain edit. Edit for a tired reader.");

    // Nothing changed: the session is reused.
    await turn(4);
    expect(h.engine.sessions).toHaveLength(3);
    skills.stop();
    await h.runtime.stop();
  });

  test("the Skills section is added to injected instructions too", async () => {
    const engine = new ScriptedAdapter();
    const t = testRuntime({
      adapters: { "mock-a": engine },
      overrides: { instructions: () => "Custom instructions." },
    });
    t.runtime.start();
    const skills = attachSkills(t.runtime, join(tempDir(), "skills"));
    const bot = t.runtime.bots.create({
      name: "Kivo",
      avatar: { shape: "crane", color: "teal" },
      connectionId: "mock-a",
    });
    t.runtime.bots.update({ id: bot.id, skills: ["source-check"] });
    t.runtime.orchestrator.send({ botId: bot.id, text: "Hi", clientId: "c1" });
    for (let i = 0; i < 200 && engine.sessions.length === 0; i++) await Bun.sleep(2);
    const text = engine.last().ctx.instructions;
    expect(text.startsWith("Custom instructions.\n")).toBe(true);
    expect(text).toContain("- source-check: Source check.");
    skills.stop();
    await t.runtime.stop();
  });
});

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AppEvent, BotTemplateSchema, type RoutineSchedule } from "@kivobot/contracts";
import { Cron } from "croner";
import { MemoryService } from "../memory";
import { botMemoryPath } from "../prompt";
import { toRoutine } from "../scheduler";
import { testRuntime } from "../testing";
import {
  buildBotFromTemplate,
  createBotFromTemplate,
  getTemplate,
  listTemplates,
  type TemplateCreateDeps,
} from "./index";

const IDS = [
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
];

/** Every string a user can read in a template. The cron is data, not text. */
function textOf(t: ReturnType<typeof listTemplates>[number]): string[] {
  return [
    t.name,
    t.summary,
    t.description,
    ...t.examples,
    t.job,
    t.instructions,
    t.starterMemory,
    t.firstMessage,
    t.modelNote,
    ...t.routines.flatMap((r) => [r.name, r.instruction]),
  ];
}

// Apps and brands KivoBot does not support yet (master plan 4.15: a template needs no
// connected app and names no product but the user's own engines).
const UNSUPPORTED_NAMES =
  /\b(notion|slack|gmail|google|github|gitlab|bitbucket|jira|linear|trello|asana|obsidian|discord|telegram|whatsapp|imessage|twitter|linkedin|instagram|tiktok|youtube|facebook|reddit|figma|dropbox|onedrive|icloud|outlook|zoom|stripe|shopify|spotify|airtable|zapier|openai|chatgpt|gpt|gemini|grok|claude|codex|opencode|anthropic|superbot)\b/i;
// A path: a leading slash or tilde, a drive letter, or two or more slashes joining words.
const PATH = /(^|[\s("'`])(~|\.{1,2})?\/[\w.-]+|[A-Za-z]:\\|\w+\/\w+\/\w+/;
// A key or a secret: a known prefix, or a word that names one.
const KEY =
  /\b(sk-[A-Za-z0-9]{6,}|ghp_[A-Za-z0-9]+|AKIA[A-Z0-9]{8,}|api[ _-]?key|password|passcode|secret|bearer|token)\b/i;

describe("the ten templates (master plan 4.15)", () => {
  const all = listTemplates();

  test("they are the ten of the plan, in order, with unique ids", () => {
    expect(all.map((t) => t.id)).toEqual(IDS);
    expect(new Set(all.map((t) => t.name)).size).toBe(10);
    expect(getTemplate("researcher")?.name).toBe("Researcher");
    expect(getTemplate("nope")).toBeNull();
  });

  for (const template of all) {
    describe(template.id, () => {
      test("passes the schema", () => {
        expect(BotTemplateSchema.parse(template)).toEqual(template);
      });

      test("has a job of one sentence, short instructions, and three examples", () => {
        expect(template.job.length).toBeLessThanOrEqual(500);
        expect(template.job.match(/[.!?](\s|$)/g)?.length).toBe(1);
        const lines = template.instructions.split("\n");
        expect(lines.length).toBeGreaterThanOrEqual(5);
        expect(lines.length).toBeLessThanOrEqual(12);
        for (const line of lines) {
          expect(line.trim().length).toBeGreaterThan(0);
          expect(line.length).toBeLessThanOrEqual(160);
        }
        expect(template.instructions.length).toBeLessThanOrEqual(8_000);
        expect(template.examples).toHaveLength(3);
        expect(template.summary.length).toBeLessThanOrEqual(100);
        expect(template.modelNote.length).toBeGreaterThan(0);
      });

      test("starter memory has the four headings, with Rules and Preferences filled", () => {
        const memory = template.starterMemory;
        const order = ["# Job", "# Rules", "# Preferences", "# Work log"].map((h) =>
          memory.indexOf(h),
        );
        expect(order.every((i) => i >= 0)).toBe(true);
        expect([...order].sort((a, b) => a - b)).toEqual(order);
        const between = (a: string, b: string) =>
          memory.slice(memory.indexOf(a) + a.length, memory.indexOf(b)).trim();
        expect(between("# Job", "# Rules")).toBe(template.job);
        expect(between("# Rules", "# Preferences").length).toBeGreaterThan(0);
        expect(between("# Preferences", "# Work log").length).toBeGreaterThan(0);
      });

      test("has zero to two routines with a valid cron", () => {
        expect(template.routines.length).toBeLessThanOrEqual(2);
        for (const r of template.routines) {
          expect(() => new Cron(r.cron, { paused: true })).not.toThrow();
          expect(r.name.length).toBeLessThanOrEqual(80);
        }
      });

      test("the first message greets in one line, says what it does, and asks one to three questions", () => {
        const lines = template.firstMessage.split("\n");
        expect(lines[0]).toBe(`Hi, I'm ${template.name}.`);
        expect(lines[1]?.length).toBeGreaterThan(0);
        expect(lines[2]).toBe("");
        const questions = lines.filter((l) => /^\d\. /.test(l));
        expect(questions.length).toBeGreaterThanOrEqual(1);
        expect(questions.length).toBeLessThanOrEqual(3);
      });

      test("reads the first reply as answers only while its memory has an open answer", () => {
        // A rule that always held would turn the first message of every new session into
        // answers. This one stops once the bot has written the answers down.
        expect(template.instructions.split("\n").at(-1)).toBe(
          "If your memory still says 'not set yet', the user's reply answers your opening questions. Save the answers there. Do not greet again.",
        );
        expect(template.instructions).not.toContain("already asked");
        expect(template.starterMemory).toContain("not set yet");
      });

      test("never switches a routine on by itself", () => {
        const rule = "Never turn a routine on. The user does that.";
        expect(template.instructions.includes(rule)).toBe(template.routines.length > 0);
      });

      test("holds no file path, key, or app KivoBot does not support", () => {
        for (const text of textOf(template)) {
          expect(text).not.toMatch(PATH);
          expect(text).not.toMatch(KEY);
          expect(text).not.toMatch(UNSUPPORTED_NAMES);
          expect(text).not.toContain("—");
        }
      });
    });
  }

  test("the checks themselves catch what they should", () => {
    expect("Open /Users/me/code and look").toMatch(PATH);
    expect("Use ~/notes").toMatch(PATH);
    expect("see src/app/main").toMatch(PATH);
    expect("and/or").not.toMatch(PATH);
    expect("Paste your API key").toMatch(KEY);
    expect("sk-abcdef123456").toMatch(KEY);
    expect("Post it to Slack").toMatch(UNSUPPORTED_NAMES);
    expect("Linear progress").toMatch(UNSUPPORTED_NAMES);
  });
});

describe("reply style and model advice (M2, T52b)", () => {
  test("each template's reply style and whether it needs a strong model", () => {
    const rows = listTemplates().map((t) => [
      t.id,
      t.replyStyle ?? "normal",
      t.strongModel === true,
    ]);
    expect(Object.fromEntries(rows.map(([id, style]) => [id, style]))).toEqual({
      developer: "normal",
      "code-reviewer": "normal",
      writer: "normal",
      researcher: "detailed",
      "marketing-planner": "detailed",
      "project-manager": "normal",
      "morning-brief": "short",
      "file-organizer": "short",
      "repo-watcher": "short",
      "study-coach": "normal",
    });
    expect(
      rows
        .filter(([, , strong]) => strong)
        .map(([id]) => id)
        .sort(),
    ).toEqual([
      "marketing-planner",
      "morning-brief",
      "project-manager",
      "researcher",
      "study-coach",
      "writer",
    ]);
  });
});

describe("buildBotFromTemplate", () => {
  const template = getTemplate("morning-brief");
  if (!template) throw new Error("missing template");

  test("returns the bot fields, the memory, the routines, and the first message", () => {
    const built = buildBotFromTemplate(template, {}, "Europe/Berlin");
    expect(built.bot).toEqual({
      name: "Morning Brief",
      avatar: template.avatar,
      job: template.job,
      instructions: template.instructions,
      templateId: "morning-brief",
      model: null,
      skills: ["daily-brief"],
      replyStyle: "short",
    });
    expect(built.memory).toBe(template.starterMemory);
    expect(built.firstMessage).toBe(template.firstMessage);
    const schedule: RoutineSchedule = { kind: "cron", expr: "0 8 * * *", tz: "Europe/Berlin" };
    expect(built.routines).toEqual([
      {
        name: "Morning brief",
        instruction: template.routines[0]?.instruction ?? "",
        schedule,
        scheduleText: "At 08:00 AM",
        enabled: false,
        missedPolicy: "skip",
      },
    ]);
  });

  test("a name, an avatar, and a model override the template's own", () => {
    const built = buildBotFromTemplate(template, {
      name: "  Dawn  ",
      avatar: { shape: "fox", color: "lime" },
      model: "mock-a-deep",
    });
    expect(built.bot).toMatchObject({
      name: "Dawn",
      avatar: { shape: "fox", color: "lime" },
      model: "mock-a-deep",
      templateId: "morning-brief",
    });
    expect(buildBotFromTemplate(template, { name: "   " }).bot.name).toBe("Morning Brief");
  });

  test("every routine of every template reads as words", () => {
    for (const t of listTemplates()) {
      for (const r of buildBotFromTemplate(t).routines) {
        expect(r.scheduleText.length).toBeGreaterThan(0);
      }
    }
    expect(
      buildBotFromTemplate(getTemplate("repo-watcher") ?? template).routines.map(
        (r) => r.scheduleText,
      ),
    ).toEqual(["At 09:00 AM, Monday through Friday", "At 09:00 AM, only on Monday"]);
  });
});

describe("createBotFromTemplate", () => {
  let dataDir: string;
  beforeAll(() => {
    dataDir = mkdtempSync(join(tmpdir(), "kivobot-templates-"));
  });
  afterAll(() => {
    rmSync(dataDir, { recursive: true, force: true });
  });

  function setup() {
    const rt = testRuntime({ overrides: { workspaceRoot: join(dataDir, "workspaces") } });
    const { runtime } = rt;
    const deps: TemplateCreateDeps = {
      store: runtime.store,
      hub: runtime.hub,
      clock: runtime.clock,
      bots: runtime.bots,
      orchestrator: runtime.orchestrator,
      memory: new MemoryService({
        dataDir,
        store: runtime.store,
        hub: runtime.hub,
        clock: runtime.clock,
        settings: () => runtime.settings(),
      }),
      dataDir,
      timeZone: "UTC",
    };
    const events: AppEvent[] = [];
    runtime.hub.subscribe({ event: (_s, e) => events.push(e) });
    return { ...rt, deps, events };
  }

  test("makes the bot, its memory, its routines (off), and a first message, with no run", () => {
    const { store, deps, events } = setup();
    const bot = createBotFromTemplate(deps, { templateId: "repo-watcher", connectionId: "mock-a" });
    const template = getTemplate("repo-watcher");
    if (!template) throw new Error("missing template");

    expect(bot).toMatchObject({
      name: "Repo Watcher",
      templateId: "repo-watcher",
      job: template.job,
      instructions: template.instructions,
      avatar: template.avatar,
      connectionId: "mock-a",
      isPrimary: false,
      canAskTeam: true,
      replyStyle: "short",
    });
    expect(store.bots.get(bot.id)).toEqual(bot);

    // Starter memory, and the bot is not told it was edited.
    expect(readFileSync(botMemoryPath(dataDir, bot.id), "utf8")).toBe(template.starterMemory);
    expect(existsSync(bot.workspacePath)).toBe(true);

    // Routines: off, in words, skip policy, nothing due.
    const routines = store.routines.list(bot.id);
    expect(routines.map((r) => [r.name, r.enabled, r.missedPolicy, r.nextRunAt])).toEqual([
      ["Repo check", false, "skip", null],
      ["Stale branch review", false, "skip", null],
    ]);
    expect(routines[0]?.schedule).toEqual({ kind: "cron", expr: "0 9 * * 1-5", tz: "UTC" });
    expect(routines[0]?.scheduleText).toBe("At 09:00 AM, Monday through Friday");

    // One bot message, no run, no engine.
    const { items } = store.items.history(bot.id, { limit: 50, mainChatOnly: true });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      kind: "bot_message",
      text: template.firstMessage,
      streaming: false,
      runId: null,
    });
    expect(store.runs.listByStatus(["queued", "starting", "running"])).toEqual([]);
    expect(bot.status.unread).toBe(1);
    expect(bot.status.preview).toBe("Hi, I'm Repo Watcher.");
    expect(events.map((e) => e.type)).toContain("item.added");
    // The event carries the routine as the app reads it, without the store-only fields.
    const sent = events.flatMap((e) => (e.type === "routine.updated" ? [e.routine] : []));
    expect(sent).toEqual(routines.map(toRoutine));
    expect(sent[0]).not.toHaveProperty("createdAt");
    expect(store.auditLog.list(1)[0]).toMatchObject({
      action: "bot.created_from_template",
      detail: { templateId: "repo-watcher" },
    });
  });

  test("the user can still change everything after creation", () => {
    const { runtime, deps } = setup();
    const bot = createBotFromTemplate(deps, {
      templateId: "researcher",
      connectionId: "mock-a",
      name: "Scout",
      avatar: { shape: "kite", color: "rose" },
      model: "mock-a-deep",
    });
    expect(bot).toMatchObject({
      name: "Scout",
      avatar: { shape: "kite", color: "rose" },
      model: "mock-a-deep",
      templateId: "researcher",
    });
    const changed = runtime.bots.update({
      id: bot.id,
      name: "Finder",
      instructions: "Short answers only.",
      avatar: { shape: "leaf", color: "teal" },
      model: "mock-a-quick",
    });
    expect(changed).toMatchObject({
      name: "Finder",
      instructions: "Short answers only.",
      model: "mock-a-quick",
      templateId: "researcher",
    });
  });

  test("two bots from one template get their own folders and routines", () => {
    const { store, deps } = setup();
    const a = createBotFromTemplate(deps, { templateId: "morning-brief", connectionId: "mock-a" });
    const b = createBotFromTemplate(deps, { templateId: "morning-brief", connectionId: "mock-a" });
    expect(a.slug).not.toBe(b.slug);
    expect(a.workspacePath).not.toBe(b.workspacePath);
    expect(store.routines.list(a.id)).toHaveLength(1);
    expect(store.routines.list(b.id)).toHaveLength(1);
  });

  test("an unknown template or a provider that is not ready leaves nothing behind", () => {
    const { store, deps } = setup();
    expect(() =>
      createBotFromTemplate(deps, { templateId: "nope", connectionId: "mock-a" }),
    ).toThrow("That template was not found");
    expect(() =>
      createBotFromTemplate(deps, { templateId: "writer", connectionId: "mock-c" }),
    ).toThrow("not installed");
    expect(() =>
      createBotFromTemplate(deps, { templateId: "writer", connectionId: "missing" }),
    ).toThrow("was not found");
    expect(store.bots.list()).toEqual([]);
  });

  test("a failure after the bot exists rolls back the bot, the routines, and the files", () => {
    const { store, deps } = setup();
    const homes = () =>
      existsSync(join(dataDir, "bots")) ? readdirSync(join(dataDir, "bots")) : [];
    const before = homes();
    // No earlier test made this template's workspace folder, so this create makes it.
    expect(existsSync(join(dataDir, "workspaces", "study-coach"))).toBe(false);
    let bad = 0;
    const failing: TemplateCreateDeps = {
      ...deps,
      orchestrator: {
        ...deps.orchestrator,
        itemTime: () => {
          bad += 1;
          throw new Error("disk full");
        },
      } as unknown as TemplateCreateDeps["orchestrator"],
    };
    expect(() =>
      createBotFromTemplate(failing, { templateId: "study-coach", connectionId: "mock-a" }),
    ).toThrow("disk full");
    expect(bad).toBe(1);
    expect(store.bots.list()).toEqual([]);
    expect(store.routines.listAll()).toEqual([]);
    // The home folder that was written before the failure is gone again.
    expect(homes()).toEqual(before);
    // So is the workspace folder this create made.
    expect(existsSync(join(dataDir, "workspaces", "study-coach"))).toBe(false);
  });

  test("a failure keeps a workspace folder that was there before", () => {
    const { deps } = setup();
    const kept = join(dataDir, "workspaces", "writer");
    mkdirSync(kept, { recursive: true });
    writeFileSync(join(kept, "draft.md"), "mine");
    const failing: TemplateCreateDeps = {
      ...deps,
      orchestrator: {
        ...deps.orchestrator,
        itemTime: () => {
          throw new Error("disk full");
        },
      } as unknown as TemplateCreateDeps["orchestrator"],
    };
    expect(() =>
      createBotFromTemplate(failing, { templateId: "writer", connectionId: "mock-a" }),
    ).toThrow("disk full");
    expect(readFileSync(join(kept, "draft.md"), "utf8")).toBe("mine");
  });
});

import { describe, expect, test } from "bun:test";
import { type Bot, RUN_TRIGGERS } from "@kivobot/contracts";
import {
  buildInstructions,
  buildTurnContext,
  capMemory,
  type MemoryFiles,
  starterMemory,
} from "./index";
import { KIVOBOT_TOOL_LINES } from "./instructions";

const AT = "2026-11-23T09:00:00.000Z";

function bot(overrides: Partial<Bot> = {}): Bot {
  return {
    id: "01JBOT0000000000000000000A",
    name: "Kivo",
    slug: "kivo",
    avatar: { shape: "crane", color: "teal" },
    job: "Keep the team on track and pick the right bot for each task.",
    instructions: null,
    isPrimary: false,
    hidden: false,
    pinned: false,
    canAskTeam: true,
    templateId: null,
    snoozedUntil: null,
    paused: false,
    allowedAppIds: null,
    helpersAllowed: true,
    helperConnectionIds: null,
    connectionId: "mock-a",
    model: null,
    effort: null,
    permissionMode: "ask",
    workspacePath: "/Users/sam/KivoBot/kivo",
    loadProjectInstructions: false,
    status: { state: "idle", activity: null, preview: "", unread: 0, needsYou: false },
    createdAt: AT,
    updatedAt: AT,
    lastActivityAt: null,
    ...overrides,
  };
}

const memory: MemoryFiles = {
  botPath: "/data/bots/01JBOT0000000000000000000A/MEMORY.md",
  botContent: "# Job\n\nRun the team.\n\n# Rules\n\n- Short answers.\n",
  userPath: "/data/USER.md",
  userContent: "Name: Sam. Time zone: Europe/London.",
};

const team = [
  { name: "Researcher", job: "Finds sources and summarises them." },
  { name: "Coder", job: null },
];

describe("the standing instructions", () => {
  test("a primary bot", () => {
    const text = buildInstructions(
      bot({ isPrimary: true, instructions: "Always say which bot you asked." }),
      { name: "Sam" },
      team,
      memory,
    );
    expect(text).toMatchSnapshot();
    expect(text).toContain("You are the primary bot");
    expect(text).toContain("team_create_bot");
    expect(text).toContain("\nInstructions\nAlways say which bot you asked.");
  });

  test("a normal bot", () => {
    const text = buildInstructions(
      bot({ name: "Researcher", job: null, isPrimary: false }),
      { name: "Sam" },
      [{ name: "Kivo", job: "Leads the team." }],
      memory,
    );
    expect(text).toMatchSnapshot();
    expect(text).toContain("Your job: Not set yet. Ask what they want you to own.");
    expect(text).not.toContain("primary bot");
    expect(text).not.toContain("team_create_bot");
    expect(text).not.toContain("\nInstructions\n");
  });

  test("the Helpers block is there only when the Helpers switch is on", () => {
    const on = buildInstructions(bot({ helpersAllowed: true }), { name: "Sam" }, team, memory);
    const off = buildInstructions(bot({ helpersAllowed: false }), { name: "Sam" }, team, memory);
    expect(on).toContain("\nHelpers\n");
    expect(on).toContain("helper_run");
    expect(off).not.toContain("\nHelpers\n");
    expect(off).not.toContain("helper_run");
  });

  test("the How to reply section, word for word (T49, T52b)", () => {
    // Without page_share (T50) and progress_update (T52b), which change rules: see below.
    const text = buildInstructions(bot(), { name: "Sam" }, team, memory, {
      tools: KIVOBOT_TOOL_LINES.filter(
        (line) => line.name !== "page_share" && line.name !== "progress_update",
      ),
    });
    expect(text).toContain(
      [
        "You are chatting in KivoBot, a desktop app.",
        "",
        "How to reply",
        "- Lead with the answer or the result in one or two lines. Details come after.",
        '- Fit the length to the question. A quick question gets a few lines, not a report. "In short" means about 5 lines. A recommendation gives the pick, the main reason, and when the answer would change.',
        "- For anything longer, use short ## headings, short paragraphs, and lists. Use a table to compare things.",
        "- Before work that will take more than a minute, send one short line that says what you will do.",
        "- Check live facts (prices, dates, times, rules, opening hours) on the web before you state them, and link each source next to its fact. When asked to find something, search for it and give real results with links and the details needed to act (such as airline, times, and stops); do not hand the search back to the user. Say when you checked.",
        "- Back every figure, rule, or legal point with a source. If a number is your own estimate, say so in the same line and give the assumption behind it. Leave out claims you cannot back.",
        "- With data, clean before you count: make formats match (dates, names, spaces), then remove duplicates, then total. Check that the totals add up before you report them.",
        "- Answer what was asked, every part of it, and nothing more. Do not narrow it (such as dropping rows outside a date range) or widen it (extra points, side notes, or facts the user never gave, as in an email you write for them). When asked for options, make them really different. When the user leaves a detail open within limits they gave (such as dates in a window), pick it yourself and say which. If the scope is unclear and it changes the answer, ask; otherwise state your assumption in one line.",
        "- End with at most one question, and only when you need the answer or it helps the user pick the next step.",
        "- Plain words. No filler at the start, and no summary that repeats what you just said.",
        "",
        "Your tools for replies",
      ].join("\n"),
    );
    expect(text).not.toContain("Reply like a teammate in chat");
    expect(text).not.toContain("one-line heads-up");
    expect(text).not.toContain("page_share");
    expect(text).not.toContain("progress_update");
  });

  test("the page rules come after the third reply rule only with page_share", () => {
    // page_share is one of KivoBot's tools since T50, so the rules are there by default.
    expect(KIVOBOT_TOOL_LINES.map((line) => line.name)).toContain("page_share");
    const text = buildInstructions(bot(), { name: "Sam" }, team, memory);
    expect(text).toContain(
      [
        "- For anything longer, use short ## headings, short paragraphs, and lists. Use a table to compare things.",
        "- If a reply would run past about 15 lines (a plan, a report, a guide), write it to a Markdown file in your folder and share it with page_share. In chat, give a 3-to-5-line summary and, only when it helps, one question about the next step.",
        "- After you share a page, do not repeat it in chat. The summary gives the key results (numbers, names, dates) and where the rest is.",
        '- Do not narrate your work in the reply (no "I\'ll check..." or "Now I\'m reading..."). During work that has steps, show it with progress_update. The reply starts with the result.',
      ].join("\n"),
    );
    const without = buildInstructions(bot(), { name: "Sam" }, team, memory, {
      tools: KIVOBOT_TOOL_LINES.filter((line) => line.name !== "page_share"),
    });
    expect(without).not.toContain("share it with page_share");
    expect(without).not.toContain("After you share a page");
    expect(without).not.toContain("Share long work with page_share");
  });

  test("the reply style adds one line; Normal adds none (T52b)", () => {
    const normal = buildInstructions(bot(), { name: "Sam" }, team, memory);
    const unset = buildInstructions(bot({ replyStyle: "normal" }), { name: "Sam" }, team, memory);
    expect(unset).toBe(normal);
    const short = buildInstructions(bot({ replyStyle: "short" }), { name: "Sam" }, team, memory);
    expect(short).toContain(
      "- Plain words. No filler at the start, and no summary that repeats what you just said.\n- Keep replies short: the answer and the key detail, under about 8 lines, unless the user asks for more.\n\nYour tools for replies",
    );
    const detailed = buildInstructions(
      bot({ replyStyle: "detailed" }),
      { name: "Sam" },
      team,
      memory,
    );
    expect(detailed).toContain(
      "- Give full detail: reasons, steps, and examples, still with the answer first and headings for long replies.",
    );
    expect(detailed).not.toContain("Keep replies short");
    expect(normal).not.toContain("Keep replies short");
    expect(normal).not.toContain("Give full detail");
  });

  test("Your tools for replies follows How to reply and names only tools the bot has (T52b)", () => {
    const text = buildInstructions(bot(), { name: "Sam" }, team, memory);
    const how = text.indexOf("How to reply");
    const tools = text.indexOf("Your tools for replies");
    const folder = text.indexOf("You work on Sam's own Mac.");
    expect(how).toBeGreaterThan(-1);
    expect(tools).toBeGreaterThan(how);
    expect(folder).toBeGreaterThan(tools);
    const section = text.slice(tools, folder);
    for (const name of ["progress_update", "ask_user", "page_share", "chart", "web_search"]) {
      expect(section).toContain(name);
    }
    expect(section).toContain("use your program's own web search and fetch tools");
    const bare = buildInstructions(bot(), { name: "Sam" }, team, memory, { tools: [] });
    const bareSection = bare.slice(bare.indexOf("Your tools for replies"));
    expect(bareSection).toContain("language chart");
    for (const name of ["progress_update", "ask_user", "page_share", "web_search"]) {
      expect(bare).not.toContain(name);
    }
  });

  test("skill_read is listed only for a bot with a skill on (T52b)", () => {
    const none = buildInstructions(bot(), { name: "Sam" }, team, memory);
    expect(none).not.toContain("- skill_read:");
    const some = buildInstructions(bot({ skills: ["small-steps"] }), { name: "Sam" }, team, memory);
    expect(some).toContain("- skill_read: load one of the skills listed under Skills");
  });

  test("with asking other bots off, team_ask is not offered", () => {
    const text = buildInstructions(bot({ canAskTeam: false }), { name: "" }, [], memory);
    expect(text).toContain("Asking other bots is switched off for you.");
    expect(text).not.toContain("- team_ask:");
    expect(text).toContain("You are Kivo, an AI teammate of the user.");
    expect(text).toContain("- No other bots yet.");
  });

  test("a memory file past 8,000 characters is cut, with a note to tidy it", () => {
    const long = "x".repeat(9_000);
    const capped = capMemory(long);
    expect(capped.startsWith("x".repeat(8_000))).toBe(true);
    expect(capped).toContain("Tidy it");
    expect(capped.length).toBeLessThan(8_200);
    const text = buildInstructions(bot(), { name: "Sam" }, [], { ...memory, botContent: long });
    expect(text).toContain("longer than 8,000 characters");
  });

  test("a new bot's memory file has the four headings", () => {
    expect(starterMemory({ job: null })).toBe("# Job\n\n# Rules\n\n# Preferences\n\n# Work log\n");
    expect(starterMemory({ job: "Write release notes." })).toContain(
      "# Job\n\nWrite release notes.\n\n# Rules",
    );
  });
});

describe("the context block of a turn", () => {
  const now = Date.parse(AT);
  for (const kind of RUN_TRIGGERS) {
    test(`trigger ${kind}`, () => {
      const from = kind === "routine" ? "Morning brief" : kind === "peer" ? "Researcher" : null;
      const text = buildTurnContext({ kind, from }, now, [], [], "Europe/London");
      expect(text).toMatchSnapshot();
      expect(text.startsWith("<kivobot-context>\n")).toBe(true);
      expect(text.endsWith("\n</kivobot-context>")).toBe(true);
      expect(text).toContain(`Trigger: ${kind}`);
    });
  }

  test("memory changes and extra lines from other parts of the system", () => {
    const text = buildTurnContext(
      { kind: "user" },
      now,
      [{ scope: "bot", by: "the user, in the Memory tab" }, { scope: "user" }],
      ["The late answer to your question is below.", "  "],
      "UTC",
    );
    expect(text).toMatchSnapshot();
    expect(text).toContain("Your memory file changed outside this chat, by the user");
    expect(text).toContain("The shared user file changed outside this chat.");
    expect(text).toContain("The late answer to your question is below.");
  });

  test("an unknown time zone falls back to UTC", () => {
    expect(buildTurnContext({ kind: "user" }, now, [], [], "Not/AZone")).toContain("(UTC)");
  });
});

import { describe, expect, test } from "bun:test";
import type { Item, Run, UserMessageItem } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { isOpenable, opensFilesHere } from "../../undo/FilesChangedNote";
import { useExpanded } from "./expanded";
import { nextLayout, replyLayout } from "./layout";
import {
  costLabel,
  durationLabel,
  footerText,
  holdsWholeRun,
  latestRunOf,
  runItemsOf,
  selectCanTryAgain,
  selectFooter,
  toolCallsIn,
} from "./runInfo";
import { foldsMessage, UserMessage } from "./UserMessage";

const lines = (n: number, text = "A line") =>
  Array.from({ length: n }, (_, i) => `${text} ${i}`).join("\n");

describe("replyLayout", () => {
  test("a short reply is a bubble", () => {
    expect(replyLayout("Yes.\nIt works.\nNothing else.")).toBe("bubble");
    expect(replyLayout("")).toBe("bubble");
  });

  test("a heading makes a document", () => {
    expect(replyLayout("Done.\n\n## Next\n\nMore.")).toBe("document");
    expect(replyLayout("# Title")).toBe("document");
    // A hash with no space is not a heading.
    expect(replyLayout("#hashtag and #2")).toBe("bubble");
  });

  test("a table makes a document", () => {
    expect(replyLayout("| a | b |\n|---|---|\n| 1 | 2 |")).toBe("document");
    expect(replyLayout("a | b\n--- | ---\n1 | 2")).toBe("document");
    expect(replyLayout("Use a | b to pipe.")).toBe("bubble");
  });

  test("a code block of more than 12 lines makes a document; 12 lines do not", () => {
    // Every other code line is blank, so the 12 non-empty lines rule does not decide.
    const code = (n: number) =>
      Array.from({ length: n }, (_, i) => (i % 2 ? "" : "x = 1")).join("\n");
    expect(replyLayout(`\`\`\`\n${code(12)}\n\`\`\``)).toBe("bubble");
    expect(replyLayout(`\`\`\`\n${code(13)}\n\`\`\``)).toBe("document");
    // Still open while streaming: the lines so far count.
    expect(replyLayout(`\`\`\`ts\n${lines(13, "x")}`)).toBe("document");
  });

  test("a heading inside code does not count", () => {
    expect(replyLayout("```\n# not a heading\n```")).toBe("bubble");
  });

  test("12 non-empty lines are a bubble, 13 a document, blank lines left out", () => {
    expect(replyLayout(lines(12))).toBe("bubble");
    expect(replyLayout(lines(12).replaceAll("\n", "\n\n"))).toBe("bubble");
    expect(replyLayout(lines(13))).toBe("document");
  });

  test("1,200 characters are a bubble, 1,201 a document", () => {
    expect(replyLayout("a".repeat(1_200))).toBe("bubble");
    expect(replyLayout("a".repeat(1_201))).toBe("document");
  });

  test("while streaming it switches once and never back", () => {
    let layout = nextLayout(null, "Checking");
    expect(layout).toBe("bubble");
    layout = nextLayout(layout, "Checking\n\n## Results");
    expect(layout).toBe("document");
    // Streamdown can repair a half-finished line in a way that drops the heading for a moment.
    layout = nextLayout(layout, "Checking");
    expect(layout).toBe("document");
  });
});

describe("Show more for your own messages", () => {
  test("folds over 12 lines or 1,200 characters", () => {
    expect(foldsMessage(lines(12))).toBe(false);
    expect(foldsMessage(lines(13))).toBe(true);
    expect(foldsMessage("a".repeat(1_200))).toBe(false);
    expect(foldsMessage("a".repeat(1_201))).toBe(true);
  });
});

const run = (patch: Partial<Run> = {}): Run => ({
  ...examples.run,
  status: "completed",
  startedAt: "2026-11-24T10:00:00.000Z",
  endedAt: "2026-11-24T10:02:14.000Z",
  usage: { inputTokens: 10, outputTokens: 10, costUsd: 0.04 },
  parentRunId: null,
  helper: null,
  ...patch,
});

describe("the run footer", () => {
  test("times", () => {
    expect(durationLabel(0)).toBe("under 1 s");
    expect(durationLabel(400)).toBe("under 1 s");
    expect(durationLabel(999)).toBe("under 1 s");
    expect(durationLabel(-5)).toBe("under 1 s");
    expect(durationLabel(1_000)).toBe("1 s");
    expect(durationLabel(8_000)).toBe("8 s");
    expect(durationLabel(59_400)).toBe("59 s");
    expect(durationLabel(134_000)).toBe("2 min 14 s");
    expect(durationLabel(120_000)).toBe("2 min");
    expect(durationLabel(3_780_000)).toBe("1 h 3 min");
    expect(durationLabel(3_600_000)).toBe("1 h");
  });

  test("costs", () => {
    expect(costLabel(0.04)).toBe("$0.04");
    expect(costLabel(1.5)).toBe("$1.50");
    expect(costLabel(0.004)).toBe("<$0.01");
  });

  test("time, tools, and cost for a provider billed per token", () => {
    expect(footerText({ run: run(), tools: 6, billing: "api_key" })).toBe(
      "Took 2 min 14 s · 6 tools · $0.04",
    );
    expect(footerText({ run: run(), tools: 1, billing: "api_key" })).toBe(
      "Took 2 min 14 s · 1 tool · $0.04",
    );
  });

  test("no tools at 0, and no cost on a plan or without a cost", () => {
    expect(footerText({ run: run(), tools: 0, billing: "plan" })).toBe("Took 2 min 14 s");
    expect(footerText({ run: run({ usage: null }), tools: 0, billing: "api_key" })).toBe(
      "Took 2 min 14 s",
    );
  });

  test("a failed run says it stopped, with no cost", () => {
    expect(
      footerText({
        run: run({ status: "failed", endedAt: "2026-11-24T10:00:12.000Z" }),
        tools: 2,
        billing: "api_key",
      }),
    ).toBe("Stopped after 12 s · 2 tools");
  });

  test("a run of less than a second says under 1 s, never 0 s", () => {
    const quick = { startedAt: "2026-11-24T10:00:00.000Z", endedAt: "2026-11-24T10:00:00.300Z" };
    expect(footerText({ run: run(quick), tools: 0, billing: "plan" })).toBe("Took under 1 s");
    expect(footerText({ run: run({ ...quick, status: "failed" }), tools: 1, billing: null })).toBe(
      "Stopped in under 1 s · 1 tool",
    );
  });

  test("nothing while the run goes, or when it never started", () => {
    expect(footerText({ run: run({ status: "running" }), tools: 0, billing: null })).toBeNull();
    expect(footerText({ run: run({ startedAt: null }), tools: 0, billing: null })).toBeNull();
  });
});

describe("which reply has the footer and Try again", () => {
  const bot = { ...examples.bot, id: "B1", connectionId: "C1" };
  const msg = (id: string, runId: string, patch: Partial<Item> = {}): Item =>
    ({
      ...examples.items.bot_message,
      id,
      runId,
      botId: "B1",
      fromHelper: false,
      ...patch,
    }) as Item;
  const tool = (id: string, runId: string): Item =>
    ({ ...examples.items.tool_call, id, runId, botId: "B1", fromHelper: false }) as Item;
  const items: Record<string, Item> = {
    "01A": msg("01A", "R1"),
    "01B": tool("01B", "R1"),
    "01C": tool("01C", "R1"),
    "01D": msg("01D", "R1"),
    "01E": tool("01E", "R1"),
    "01F": { ...tool("01F", "R1"), fromHelper: true } as Item,
  };
  const runs: Record<string, Run> = { R1: run({ id: "R1", botId: "B1" }) };
  const state = {
    items,
    runs,
    bots: { B1: bot },
    connections: { C1: { ...examples.connection, id: "C1", billing: "api_key" as const } },
  };

  test("counts the run's own tool calls and finds its last reply", () => {
    expect(runItemsOf(items, "R1")).toEqual({ lastReplyId: "01D", tools: 3 });
  });

  test("the footer is on the last reply only", () => {
    expect(selectFooter(state, "01D", "R1")).toBe("Took 2 min 14 s · 3 tools · $0.04");
    expect(selectFooter(state, "01A", "R1")).toBeNull();
  });

  test("Try again shows on the last reply of the latest run, while the bot is idle", () => {
    expect(selectCanTryAgain(state, "01D", "R1")).toBe(true);
    expect(selectCanTryAgain(state, "01A", "R1")).toBe(false);
    const later = { ...runs, R2: run({ id: "R2", botId: "B1", status: "running" }) };
    expect(latestRunOf(later, "B1")).toEqual({ latestId: "R2", busy: true });
    expect(selectCanTryAgain({ ...state, runs: later }, "01D", "R1")).toBe(false);
    const queued = { ...runs, R0: run({ id: "R0", botId: "B1", status: "queued" }) };
    expect(selectCanTryAgain({ ...state, runs: queued }, "01D", "R1")).toBe(false);
  });

  test("Try again shows only for a run your own message started", () => {
    for (const trigger of ["routine", "peer", "reply", "handoff", "system"] as const) {
      const other = { R1: run({ id: "R1", botId: "B1", trigger }) };
      expect({ trigger, shown: selectCanTryAgain({ ...state, runs: other }, "01D", "R1") }).toEqual(
        { trigger, shown: false },
      );
    }
    const helper = { R1: { ...examples.helperRun, id: "R1", botId: "B1", status: "completed" } };
    expect(selectCanTryAgain({ ...state, runs: helper as Record<string, Run> }, "01D", "R1")).toBe(
      false,
    );
    expect(selectCanTryAgain(state, "01D", "R1")).toBe(true);
  });

  test("the daemon's tool count wins over the page's own, which can be short", () => {
    expect(toolCallsIn(Object.values(items))).toBe(3);
    expect(selectFooter(state, "01D", "R1", 9)).toBe("Took 2 min 14 s · 9 tools · $0.04");
    expect(selectFooter(state, "01D", "R1", 0)).toBe("Took 2 min 14 s · $0.04");
  });

  test("the page holds a whole run only when it also holds something older", () => {
    const at = (createdAt: string, id: string, patch: Partial<Item> = {}) =>
      ({ ...msg(id, "R1"), createdAt, ...patch }) as Item;
    const queuedAt = "2026-11-24T10:00:00.000Z";
    const one = { R1: run({ id: "R1", botId: "B1", queuedAt }) };
    const during = { "01A": at("2026-11-24T10:00:05.000Z", "01A") };
    expect(holdsWholeRun({ items: during, runs: one }, "R1")).toBe(false);
    const older = { ...during, "00Z": at("2026-11-24T09:00:00.000Z", "00Z", { runId: "R0" }) };
    expect(holdsWholeRun({ items: older, runs: one }, "R1")).toBe(true);
    // An older item of another chat says nothing about this one.
    const elsewhere = {
      ...during,
      "00Z": at("2026-11-24T09:00:00.000Z", "00Z", { groupId: "G1" }),
      "00Y": at("2026-11-24T09:00:00.000Z", "00Y", { botId: "B2" }),
    };
    expect(holdsWholeRun({ items: elsewhere, runs: one }, "R1")).toBe(false);
    expect(holdsWholeRun({ items: older, runs: one }, "missing")).toBe(false);
  });
});

describe("Show more stays open when the row is drawn again", () => {
  const item = {
    ...examples.items.user_message,
    id: "01LONG",
    runId: null,
    text: lines(20),
  } as UserMessageItem;

  test("a long message starts folded", () => {
    const out = renderToStaticMarkup(
      createElement(UserMessage, { item, context: { botId: item.botId, bot: null } }),
    );
    expect(out).toContain('aria-expanded="false"');
    expect(out).toContain('data-folded="true"');
  });

  // The row reads this store, so a row drawn again finds the answer here. The browser test
  // "Show more stays open after the message scrolls out of the page" checks the drawing.
  test("the open state lives in a store by item id, not in the row", () => {
    expect(useExpanded.getState().open[item.id]).toBeUndefined();
    useExpanded.getState().toggle(item.id);
    expect(useExpanded.getState().open[item.id]).toBe(true);
    // Another message is not opened by it.
    expect(useExpanded.getState().open["01OTHER"]).toBeUndefined();
    useExpanded.getState().toggle("01OTHER");
    useExpanded.getState().toggle(item.id);
    expect(useExpanded.getState().open).toEqual({ "01OTHER": true });
    useExpanded.getState().toggle("01OTHER");
  });
});

describe("Open and Show in Finder", () => {
  const mac =
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15";
  const iphone =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148";

  test("the buttons show on the Mac's own page only, never in a phone session", () => {
    expect(opensFilesHere({ protocol: "http:", userAgent: mac })).toBe(true);
    // A phone is on the phone listener. Its browser's name says "Mac" too, and so does an
    // iPad's and a Mac's that opened the phone address.
    expect(opensFilesHere({ protocol: "https:", userAgent: iphone })).toBe(false);
    expect(opensFilesHere({ protocol: "https:", userAgent: mac })).toBe(false);
    expect(
      opensFilesHere({ protocol: "http:", userAgent: "Mozilla/5.0 (X11; Linux x86_64)" }),
    ).toBe(false);
  });

  test("Open shows for safe file types only", () => {
    for (const path of ["README.md", "notes/plan.MD", "a.txt", "data.csv", "x.json", "p.pdf"])
      expect(isOpenable(path)).toBe(true);
    for (const path of ["i.png", "i.jpg", "i.jpeg", "i.gif", "i.webp", "i.heic", "a.tsv", "a.log"])
      expect(isOpenable(path)).toBe(true);
    for (const path of [
      "run.command",
      "Tool.app",
      "site.webloc",
      "page.html",
      "page.htm",
      "art.svg",
      "feed.xml",
      "bin/tool",
      "dir.md/tool",
      ".md",
      "run.sh",
      "notes.md.command",
    ])
      expect(isOpenable(path)).toBe(false);
  });
});

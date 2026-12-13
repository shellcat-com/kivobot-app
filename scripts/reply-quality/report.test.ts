import { describe, expect, test } from "bun:test";
import type { AnswerRecord, EngineId } from "./record";
import { mergeSection, passSection } from "./report";
import { combine, taskScore } from "./score";

describe("the report", () => {
  test("adds a pass's section before Honest limits, then replaces only that section", () => {
    const doc = "# Reply quality\n\nOur words.\n\n## Honest limits\n\n- One.\n";
    const once = mergeSection(doc, "baseline", "first");
    expect(once).toContain("## Pass `baseline`\n\n<!-- reply-quality:baseline:start -->\nfirst\n");
    expect(once.indexOf("first")).toBeLessThan(once.indexOf("## Honest limits"));
    const edited = once.replace("Our words.", "Our edited words.");
    const twice = mergeSection(edited, "baseline", "second");
    expect(twice).toContain("Our edited words.");
    expect(twice).toContain("second");
    expect(twice).not.toContain("first");
    expect(twice.match(/reply-quality:baseline:start/g)?.length).toBe(1);
  });

  test("has a row for every task and engine, with dashes where nothing is scored", () => {
    const values = combine(
      [{ correct: 4, useful: 4, structure: 5, length: 3, sources: "n/a", tools: 4, question: 5 }],
      5,
    );
    const record = {
      pass: "baseline",
      engine: "claude",
      model: "model-a",
      task: 11,
      kind: "Short answer",
      size: "short",
      message: "m",
      startedAt: "2026-11-24T01:00:00.000Z",
      reply: "r",
      pages: [],
      files: [],
      tools: [],
      sources: [],
      questions: [],
      extraQuestions: 0,
      approvals: [],
      timings: { firstTokenMs: 1000, totalMs: 12_000 },
      stoppedBy: null,
      runs: [],
      usage: { runs: 1, inputTokens: 10, outputTokens: 5, costUsd: null },
      scorer: { attempts: [], scorings: [], failedScorings: 0 },
      score: { values, task: taskScore(values), speed: 5 },
    } satisfies AnswerRecord;
    const load = (_root: string, _pass: string, engine: EngineId, task: number) =>
      engine === "claude" && task === 11 ? record : null;
    const text = passSection("/nowhere", "baseline", null, load);
    const rows = text.split("\n").filter((l) => /^\| \d+\. /.test(l));
    expect(rows.length).toBe(24);
    expect(rows.find((r) => r.startsWith("| 11. Short answer | Claude Code"))).toBe(
      "| 11. Short answer | Claude Code | 4 | 4 | 5 | 3 | n/a | 4 | 5 | 5 | 4.3 | 12 s | — |",
    );
    expect(text).toContain("Rows: 1 of 24 scored.");
  });
});

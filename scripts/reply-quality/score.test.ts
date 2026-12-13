import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import {
  combine,
  type Marks,
  meetsBar,
  needsRescore,
  parseScoring,
  SCORER_PROMPT_PATH,
  scorerMessage,
  speedScore,
  taskScore,
} from "./score";
import { runOrder, TASKS } from "./tasks";

const GOOD: Marks = {
  correct: 5,
  useful: 4,
  structure: 4,
  length: 4,
  sources: "n/a",
  tools: 5,
  question: 5,
};

describe("speed bands", () => {
  test.each([
    [60, "short", 5],
    [61, "short", 4],
    [90, "short", 4],
    [120, "short", 3],
    [180, "short", 2],
    [181, "short", 1],
    [180, "medium", 5],
    [270, "medium", 4],
    [360, "medium", 3],
    [540, "medium", 2],
    [600, "medium", 1],
    [480, "long", 5],
    [720, "long", 4],
    [960, "long", 3],
    [1440, "long", 2],
    [1441, "long", 1],
  ] as const)("%d s on a %s task scores %d", (seconds, size, score) => {
    expect(speedScore(seconds, size, false)).toBe(score);
  });

  test("a task the time limit stopped scores 1", () => {
    expect(speedScore(10, "short", true)).toBe(1);
  });
});

describe("a task's score", () => {
  test("is the mean of the applicable criteria plus speed, to one decimal", () => {
    // 5 + 4 + 4 + 4 + 5 + 5 + speed 3 = 30 over 7 criteria = 4.2857
    expect(taskScore(combine([GOOD], 3))).toBe(4.3);
  });

  test("counts sources when they apply", () => {
    // 5 + 4 + 4 + 4 + 2 + 5 + 5 + 5 = 34 over 8 = 4.25
    expect(taskScore(combine([{ ...GOOD, sources: 2 }], 5))).toBe(4.3);
    expect(taskScore(combine([{ ...GOOD, sources: 1 }], 5))).toBe(4.1);
  });

  test("averages two scorings mark by mark", () => {
    const values = combine([GOOD, { ...GOOD, correct: 3, sources: 4 }], 5);
    expect(values.correct).toBe(4);
    expect(values.sources).toBe(4);
    expect(values.speed).toBe(5);
  });
});

describe("the pass bar", () => {
  test("is met at 4.0 with no criterion below 3", () => {
    const values = combine([{ ...GOOD, correct: 3, useful: 3 }], 5);
    expect(taskScore(values)).toBe(4.1);
    expect(meetsBar(values, null)).toEqual({ met: true, reasons: [] });
  });

  test("is missed by a low score", () => {
    const values = combine([{ ...GOOD, correct: 3, useful: 3, structure: 3, length: 3 }], 3);
    expect(meetsBar(values, null).met).toBe(false);
  });

  test("is missed by one criterion below 3, even with a high score", () => {
    const result = meetsBar(combine([{ ...GOOD, length: 2 }], 5), null);
    expect(result.met).toBe(false);
    expect(result.reasons).toEqual(["length is 2"]);
  });

  test("is missed by a score below the baseline's", () => {
    const result = meetsBar(combine([GOOD], 5), 4.8);
    expect(result.met).toBe(false);
    expect(result.reasons[0]).toContain("below the baseline's 4.8");
  });

  test("a miss is scored once more, and the mean of the two counts", () => {
    const first: Marks = { ...GOOD, length: 2 };
    expect(needsRescore([first], 5, null)).toBe(true);
    const second: Marks = { ...GOOD, length: 4 };
    const values = combine([first, second], 5);
    expect(values.length).toBe(3);
    expect(meetsBar(values, null).met).toBe(true);
    expect(needsRescore([first, second], 5, null)).toBe(false);
  });

  test("a task that meets the bar is not scored again", () => {
    expect(needsRescore([GOOD], 5, null)).toBe(false);
  });
});

describe("parsing a scorer's reply", () => {
  const json =
    '{"correct":4,"useful":4,"structure":5,"length":3,"sources":"n/a","tools":4,"question":5,"notes":"Too long for chat."}';

  test("reads plain JSON", () => {
    expect(parseScoring(json)).toEqual({
      correct: 4,
      useful: 4,
      structure: 5,
      length: 3,
      sources: "n/a",
      tools: 4,
      question: 5,
      notes: "Too long for chat.",
    });
  });

  test("reads JSON with extra text and a code fence around it", () => {
    const text = `Here is my scoring.\n\n\`\`\`json\n${json}\n\`\`\`\nLet me know {if} you need more.`;
    expect(parseScoring(text)?.length).toBe(3);
  });

  test("skips an object that is not a scoring and takes the next", () => {
    expect(parseScoring(`{"note": "draft"} then ${json}`)?.structure).toBe(5);
  });

  test("handles braces inside the notes", () => {
    const text = json.replace("Too long for chat.", "Uses {braces} in a note.");
    expect(parseScoring(text)?.notes).toBe("Uses {braces} in a note.");
  });

  test.each([
    "I would give it a 4 overall.",
    '{"correct":4,"useful":4}',
    '{"correct":6,"useful":4,"structure":5,"length":3,"sources":2,"tools":4,"question":5,"notes":""}',
    '{"correct":"n/a","useful":4,"structure":5,"length":3,"sources":2,"tools":4,"question":5,"notes":""}',
    '{"correct":4.5,"useful":4,"structure":5,"length":3,"sources":2,"tools":4,"question":5,"notes":""}',
    "{not json at all}",
  ])("rejects an invalid reply: %s", (text) => {
    expect(parseScoring(text)).toBeNull();
  });

  test("an invalid reply twice is a failed scoring", () => {
    const replies = ["Sure! It was good.", "Overall: 4/5."];
    expect(replies.map(parseScoring)).toEqual([null, null]);
  });
});

describe("the scorer's message", () => {
  const prompt = readFileSync(SCORER_PROMPT_PATH, "utf8");

  test("starts with the fixed prompt, word for word", () => {
    expect(
      prompt.startsWith("You are scoring one answer from an AI assistant. Be strict and fair.\n"),
    ).toBe(true);
    expect(prompt).toContain(
      '{"correct":n,"useful":n,"structure":n,"length":n,"sources":n|"n/a","tools":n,"question":n,"notes":"one or two plain sentences on the biggest problem"}',
    );
    expect(prompt).toContain("| Asks the right question |");
  });

  test("tags each part and leaves out timings", () => {
    const message = scorerMessage(prompt, {
      task: "Task text",
      good: "Note text",
      answer: "Answer text",
      pages: "",
      tools: ["shell: bun test"],
      sources: [],
    });
    for (const tag of ["task", "good_answer", "answer", "pages", "tools", "sources"]) {
      expect(message).toContain(`<${tag}>`);
      expect(message).toContain(`</${tag}>`);
    }
    expect(message).toContain("<pages>\n(none)\n</pages>");
    expect(message).not.toMatch(/seconds|timing/i);
  });
});

describe("the tasks", () => {
  test("there are 12, numbered 1 to 12, each with a note", () => {
    expect(TASKS.map((t) => t.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    for (const t of TASKS) expect(t.good.length).toBeGreaterThan(40);
  });

  test("task 7 follows task 5, and task 8 has the fixed answer", () => {
    expect(TASKS[6]?.follows).toBe(5);
    expect(TASKS[7]?.answer).toBe(
      "The kitchen tap has leaked for two weeks. I want it fixed this week. Polite but firm. My landlord is Ms. Ortega.",
    );
  });

  test("task 7 is sent right after task 5, with nothing in between", () => {
    expect(runOrder(TASKS).map((t) => t.n)).toEqual([1, 2, 3, 4, 5, 7, 6, 8, 9, 10, 11, 12]);
    expect(runOrder([TASKS[6], TASKS[4]].filter((t) => t !== undefined)).map((t) => t.n)).toEqual([
      5, 7,
    ]);
    expect(runOrder([TASKS[6]].filter((t) => t !== undefined)).map((t) => t.n)).toEqual([7]);
  });
});

import { beforeEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { question, seed } from "../testing/fixtures";
import { QuestionCard, shownOptions } from "./QuestionCard";

// Choice questions (M2, T52): the recommended option first with a chip, and a detail line.

const html = (node: React.ReactNode) => renderToStaticMarkup(node);

describe("shownOptions", () => {
  test("the recommended option comes first; the rest keep their order", () => {
    const out = shownOptions({
      options: ["Small", "Medium", "Large"],
      details: ["Fits one", null, "Fits four"],
      recommended: 2,
    });
    expect(out.map((o) => o.label)).toEqual(["Large", "Small", "Medium"]);
    expect(out.map((o) => o.recommended)).toEqual([true, false, false]);
    expect(out.map((o) => o.detail)).toEqual(["Fits four", "Fits one", null]);
  });

  test("no recommendation, or the first one, keeps the bot's order", () => {
    expect(shownOptions({ options: ["A", "B"] }).map((o) => o.label)).toEqual(["A", "B"]);
    expect(shownOptions({ options: ["A", "B"], recommended: null }).map((o) => o.label)).toEqual([
      "A",
      "B",
    ]);
    const first = shownOptions({ options: ["A", "B"], recommended: 0 });
    expect(first.map((o) => o.label)).toEqual(["A", "B"]);
    expect(first[0]?.recommended).toBe(true);
  });
});

describe("QuestionCard with details and a recommended option", () => {
  beforeEach(() => seed({ approvals: {}, questions: {} }));

  const card = question({
    questions: [
      {
        id: "plan",
        text: "Which plan should I write?",
        options: ["Quick list", "Full plan"],
        details: ["Five lines you can act on today", "Goals, steps, owners, and dates"],
        recommended: 1,
        multi: false,
      },
    ],
  });

  test("the recommended option is lettered A, carries the chip, and shows its detail", () => {
    seed({ questions: { [card.id]: card } });
    const out = html(<QuestionCard questionId={card.id} variant="pinned" />);
    const full = out.indexOf("Full plan");
    const quick = out.indexOf("Quick list");
    expect(full).toBeGreaterThan(-1);
    expect(full).toBeLessThan(quick);
    expect(out).toContain('data-recommended="true"');
    // The badge says whose view it is: the bot's, not KivoBot's.
    expect(out).toContain(">Bot&#x27;s pick<");
    expect(out).not.toContain("Recommended");
    expect(out).toContain("Goals, steps, owners, and dates");
    expect(out).toContain("text-small text-muted");
    // One question with one choice still sends on a click: no Send button.
    expect(out).not.toContain("Send answer");
    // The first button is the recommended one, under the letter A.
    const firstOption = out.slice(out.indexOf('data-testid="question-option"') - 200);
    expect(firstOption.indexOf('aria-keyshortcuts="A"')).toBeLessThan(
      firstOption.indexOf("Full plan"),
    );
  });

  test("a card without details or a recommendation looks as before", () => {
    const plain = question({
      questions: [{ id: "q", text: "Name?", options: ["Sunny", "Hoppy"], multi: false }],
    });
    seed({ questions: { [plain.id]: plain } });
    const out = html(<QuestionCard questionId={plain.id} variant="pinned" />);
    expect(out).not.toContain("s pick<");
    expect(out).not.toContain('data-testid="question-option-detail"');
  });
});

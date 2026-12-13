import { beforeEach, describe, expect, test } from "bun:test";
import type { Approval } from "@kivobot/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { ApprovalCard, CoverageText } from "../cards/ApprovalCard";
import { PinnedCards } from "../cards/PinnedCards";
import { isComplete, letterFor, pick, QuestionCard } from "../cards/QuestionCard";
import { approval, bot, question, seed } from "./fixtures";

const html = (node: React.ReactNode) => renderToStaticMarkup(node);
const mono = (text: string) =>
  html(<CoverageText approval={{ toolKind: "mcp", detail: text }} />).slice(
    "Anything that starts with this: ".length,
  );

describe("ApprovalCard", () => {
  beforeEach(() => seed({ approvals: {}, questions: {} }));

  test("pinned and pending: title, the exact command in monospace, the warning, three buttons", () => {
    const card = approval({ detail: "rm -rf build", warning: "This deletes the build folder." });
    seed({ approvals: { [card.id]: card } });
    const out = html(<ApprovalCard approvalId={card.id} variant="pinned" />);
    expect(out).toContain("Run a command");
    expect(out).toMatch(/<code[^>]*font-code[^>]*>rm -rf build<\/code>/);
    expect(out).toContain("This deletes the build folder.");
    for (const label of ["Allow once", "Always allow", "Deny"]) expect(out).toContain(`>${label}<`);
    expect(out).toContain("border-warning");
    expect(out).not.toContain("autofocus");
  });

  test("without canAlwaysAllow there is no Always allow", () => {
    const card = approval({ canAlwaysAllow: false });
    seed({ approvals: { [card.id]: card } });
    expect(html(<ApprovalCard approvalId={card.id} variant="pinned" />)).not.toContain(
      "Always allow",
    );
  });

  test("Always allow says how far the rule reaches, with the exact command or path", () => {
    const say = (toolKind: Approval["toolKind"], detail: string) =>
      html(<CoverageText approval={{ toolKind, detail }} />);
    expect(say("shell", "git status")).toBe(
      `This command, also with more arguments, but not with ; | &amp; or other shell symbols: ${mono("git status")}`,
    );
    expect(say("shell", "sudo make install")).toBe(
      `Only this exact command: ${mono("sudo make install")}`,
    );
    expect(say("file_write", "/work/out")).toBe(
      `This path, and everything inside it if it is a folder: ${mono("/work/out")}`,
    );
    expect(say("file_write", "out/a.txt")).toBe(`Only this exact path: ${mono("out/a.txt")}`);
    expect(say("mcp", "notion.search")).toBe(
      `Anything that starts with this: ${mono("notion.search")}`,
    );
    expect(say("mcp", "")).toBe("");
  });

  test("a card that saves no rule has no Always allow", () => {
    const card = approval({ detail: "", canAlwaysAllow: true });
    seed({ approvals: { [card.id]: card } });
    expect(html(<ApprovalCard approvalId={card.id} variant="pinned" />)).not.toContain(
      "Always allow",
    );
  });

  test("inline and pending: a reminder that points to the pinned card, no buttons", () => {
    const card = approval();
    seed({ approvals: { [card.id]: card } });
    const out = html(<ApprovalCard approvalId={card.id} variant="inline" />);
    expect(out).toContain("Waiting for your answer above the message box");
    expect(out).not.toContain("Allow once");
  });

  test("a helper's card says where it came from", () => {
    const card = approval({ helperLabel: "GPT-6.2 Sol" });
    seed({ approvals: { [card.id]: card } });
    expect(html(<ApprovalCard approvalId={card.id} variant="pinned" />)).toContain(
      "From the helper on GPT-6.2 Sol",
    );
  });

  test("decided cards show the result and who decided", () => {
    const cases = [
      ["allowed", "You allowed this"],
      ["denied", "You denied this"],
      ["expired", "Expired. Nobody answered in time."],
      ["cancelled", "Cancelled. The run ended before an answer."],
    ] as const;
    for (const [status, words] of cases) {
      const card = approval({ status, decidedAt: "2026-11-23T10:00:00.000Z" });
      seed({ approvals: { [card.id]: card } });
      const out = html(<ApprovalCard approvalId={card.id} variant="inline" />);
      expect(out, status).toContain(words);
      expect(out, status).not.toContain("Allow once");
      expect(out, status).not.toContain("border-warning");
    }
  });
});

describe("QuestionCard", () => {
  const two = question({
    questions: [
      { id: "color", text: "Which colour?", options: ["Teal", "Amber", "Rose"], multi: false },
      { id: "sizes", text: "Which sizes?", options: ["Small", "Large"], multi: true },
    ],
  });

  test("pinned and pending: lettered options, Something else, and Send answer", () => {
    seed({ questions: { [two.id]: two } });
    const out = html(<QuestionCard questionId={two.id} variant="pinned" />);
    expect(out).toContain("Which colour?");
    expect(out).toContain("Pick one or more");
    expect(out).toContain('aria-keyshortcuts="A"');
    expect(out).toContain('aria-keyshortcuts="D"');
    expect(out).toContain("Something else");
    expect(out).toContain("Send answer");
    expect(out).toContain("Answer every question to send");
  });

  test("the heading is the question, or a count when there are several", () => {
    seed({ questions: { [two.id]: two } });
    const several = html(<QuestionCard questionId={two.id} variant="pinned" />);
    expect(several).toContain("2 questions</h3>");
    expect(several).not.toContain("Question: ");
    const one = question({
      questions: [{ id: "q", text: "Name?", options: ["Sunny", "Hoppy"], multi: false }],
    });
    seed({ questions: { [one.id]: one } });
    expect(html(<QuestionCard questionId={one.id} variant="pinned" />)).toContain(
      '<span class="sr-only">Question: </span>Name?</h3>',
    );
  });

  test("a single single-choice question sends on pick, so it has no Send button", () => {
    const one = question({
      questions: [{ id: "q", text: "Name?", options: ["Sunny", "Hoppy"], multi: false }],
    });
    seed({ questions: { [one.id]: one } });
    const out = html(<QuestionCard questionId={one.id} variant="pinned" />);
    expect(out).toContain("Sunny");
    expect(out).not.toContain("Send answer");
  });

  test("inline and pending: a reminder, no options to press", () => {
    seed({ questions: { [two.id]: two } });
    const out = html(<QuestionCard questionId={two.id} variant="inline" />);
    expect(out).toContain("Waiting for your answer above the message box");
    expect(out).not.toContain("question-option");
  });

  test("with_bot: says the bot is answering and keeps its options usable", () => {
    const card = { ...two, status: "with_bot" as const };
    seed({ questions: { [card.id]: card } });
    const out = html(<QuestionCard questionId={card.id} variant="inline" />);
    expect(out).toContain(`${bot.name} is answering`);
    expect(out).toContain("question-option");
  });

  test("answered: the answers and who answered", () => {
    const byUser = {
      ...two,
      status: "answered" as const,
      answeredBy: "user" as const,
      answers: { color: ["Teal"], sizes: ["Small", "Large"] },
    };
    seed({ questions: { [byUser.id]: byUser } });
    let out = html(<QuestionCard questionId={byUser.id} />);
    expect(out).toContain("Small, Large");
    expect(out).toContain("Answered by you");
    const byBot = { ...byUser, answeredBy: "bot" as const };
    seed({ questions: { [byBot.id]: byBot } });
    out = html(<QuestionCard questionId={byBot.id} />);
    expect(out).toContain(`Answered by ${bot.name}`);
  });

  test("cancelled and expired say so", () => {
    for (const [status, words] of [
      ["cancelled", "Cancelled. The question was closed."],
      ["expired", "Expired. Nobody answered in time."],
    ] as const) {
      const card = { ...two, status };
      seed({ questions: { [card.id]: card } });
      expect(html(<QuestionCard questionId={card.id} />), status).toContain(words);
    }
  });

  test("a helper's question says where it came from", () => {
    const card = { ...two, helperLabel: "Claude Opus 5.5" };
    seed({ questions: { [card.id]: card } });
    expect(html(<QuestionCard questionId={card.id} variant="pinned" />)).toContain(
      "From the helper on Claude Opus 5.5",
    );
  });

  test("letters, picking, and completeness", () => {
    expect(letterFor(0)).toBe("A");
    expect(letterFor(3)).toBe("D");
    let answers = pick({}, "color", "Teal", false);
    answers = pick(answers, "color", "Rose", false);
    expect(answers.color).toEqual(["Rose"]);
    answers = pick(answers, "sizes", "Small", true);
    answers = pick(answers, "sizes", "Large", true);
    answers = pick(answers, "sizes", "Small", true);
    expect(answers.sizes).toEqual(["Large"]);
    expect(isComplete(two, answers)).toBe(true);
    expect(isComplete(two, { color: ["Teal"] })).toBe(false);
  });
});

describe("PinnedCards", () => {
  test("shows the oldest card and how many more wait", () => {
    const a = approval({ id: "01A" });
    const b = approval({ id: "01B", title: "Edit a file" });
    seed({ approvals: { [a.id]: a, [b.id]: b } });
    const out = html(<PinnedCards cards={[a, b]} />);
    expect(out).toContain("pinned-approval-card");
    expect(out).toContain("Run a command");
    expect(out).not.toContain("Edit a file");
    expect(out).toContain("1 more waiting after this one");
  });
});

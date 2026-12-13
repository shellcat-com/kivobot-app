import { afterEach, describe, expect, test } from "bun:test";
import type { WorkflowReviewItem } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { renderItem } from "../chat/renderItem";
import "./register";
import "../skills/register";
import { BotSkills } from "../skills/BotSkills";
import { SkillsPane, tooLarge } from "../skills/SkillsPane";
import { RunTimeline } from "./RunTimeline";
import { useWorkflowsStore } from "./useWorkflows";
import { stepsProblem } from "./WorkflowEditor";
import { WorkflowsPane } from "./WorkflowsPane";

// Skills and workflows in the web app (M2, T43): the review card, a run's timeline, the
// editor's step checks, and the two panes. Clicks are checked in the browser test.

const html = (node: React.ReactNode) => renderToStaticMarkup(node);
const card = examples.items.workflow_review as WorkflowReviewItem;
const context = { botId: card.botId, bot: null };

afterEach(() => {
  useWorkflowsStore.setState({ workflows: null, runs: null, error: null });
});

describe("the review card", () => {
  test("a pending card names the step, shows the reply, and offers three answers", () => {
    const out = html(renderItem(card, context));
    expect(out).toContain('data-testid="review-card"');
    expect(out).toContain("Review step 2");
    expect(out).toContain("From the workflow &quot;Weekly report&quot;");
    expect(out).toContain("Check: Check the numbers before it goes out.");
    expect(out).toContain("Sales rose 4 % this week.");
    expect(out).toContain(">Approve<");
    expect(out).toContain(">Send back<");
    expect(out).toContain(">Stop<");
    expect(out).toContain("border-warning");
  });

  test("a decided card says what was decided and offers nothing", () => {
    const sent = html(
      renderItem({ ...card, status: "sent_back", note: "Add the total." }, context),
    );
    expect(sent).toContain("Sent back: Add the total.");
    expect(sent).not.toContain(">Approve<");
    expect(html(renderItem({ ...card, status: "approved" }, context))).toContain(
      "Approved. The workflow goes on.",
    );
  });

  test("a long reply shows the start, with Show all", () => {
    const out = html(renderItem({ ...card, output: "word ".repeat(400) }, context));
    expect(out).toContain("Show all");
    expect(out).toContain("…");
  });

  test("inside a helper's work it is one line", () => {
    const out = html(renderItem(card, { ...context, nested: true }));
    expect(out).toContain("Review step 2 of &quot;Weekly report&quot;");
  });
});

describe("a run's timeline", () => {
  // Server rendering reads the stores' first state, so bot names and the Open chat links are
  // checked in tests/e2e/t43-skills-workflows.e2e.ts.
  test("each step has its state in words and an icon, and the run has its state", () => {
    const out = html(<RunTimeline run={examples.workflowRun} />);
    expect(out).toContain("Waiting for your review");
    expect(out).toContain("Step 3: your review");
    expect(out).toContain(">Done<");
    expect(out).toContain("Waiting for you");
    expect(out).toContain("Sales rose 4 % this week.");
    expect(out).toContain(">Stop<");
    expect(out).toContain("lucide-circle-check");
    const done = html(
      <RunTimeline
        run={{ ...examples.workflowRun, status: "completed", endedAt: examples.times.t2 }}
      />,
    );
    expect(done).toContain("Finished");
    expect(done).not.toContain(">Stop<");
  });
});

describe("the editor's step checks", () => {
  const bot = { key: "a", kind: "bot" as const, botId: "b1", instruction: "Do it." };
  const review = { key: "b", kind: "review" as const, botId: "", instruction: "" };
  test("a bot first, a bot and words for every bot step, no review after a review", () => {
    expect(stepsProblem([bot, review])).toBeNull();
    expect(stepsProblem([review])).toBe("The first step must be a bot's.");
    expect(stepsProblem([bot, review, review])).toBe("Put a bot step between two reviews.");
    expect(stepsProblem([{ ...bot, botId: "" }])).toBe("Pick a bot for step 1.");
    expect(stepsProblem([bot, { ...bot, instruction: " " }])).toBe("Say what step 2 should do.");
  });
});

describe("the panes", () => {
  test("Workflows shows a loading row and New workflow; the rows are in the browser test", () => {
    const out = html(<WorkflowsPane />);
    expect(out).toContain("Loading workflows");
    expect(out).toContain(">New workflow<");
  });

  test("Skills shows a loading row, then the library; a bot's part shows its switches", () => {
    expect(html(<SkillsPane />)).toContain("Loading skills");
    expect(html(<SkillsPane />)).toContain(">New skill<");
    expect(html(<BotSkills bot={examples.bot} readOnly={false} />)).toContain(
      "Skills Kivo may load. All are off until you switch one on.",
    );
  });
});

describe("adding a skill", () => {
  test("too many files, or too many bytes, is refused before anything is sent", () => {
    expect(tooLarge([{ size: 10 }, { size: 10 }])).toBeNull();
    expect(tooLarge(Array.from({ length: 22 }, () => ({ size: 1 })))).toBe(
      "A skill can hold SKILL.md and at most 20 other files.",
    );
    expect(tooLarge([{ size: 512 * 1024 + 1 }])).toBe("A skill can be at most 512 KB in all.");
  });
});

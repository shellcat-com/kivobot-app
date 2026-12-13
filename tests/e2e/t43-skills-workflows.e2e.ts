import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { chatLog, createBot, finishFirstRun, isNarrow, openBot, openSettings } from "./support/app";
import { expect, test } from "./support/fixtures";

// T43 (M2): skills and workflows. Settings → Skills lists the starter skills, makes a new
// skill in the editor, adds one from a Markdown file, and deletes one; a bot's details
// switch a skill on. Settings → Workflows makes a three-step workflow with a schedule, runs
// it, and the review card in the chat sends step 2 back once with a note, then approves it.

const SHOTS = resolve(import.meta.dirname, "../../.artifacts/t43");

function settingsDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: /^Settings/ });
}

async function openPane(page: Page, id: string): Promise<Locator> {
  const dialog = settingsDialog(page);
  if (!(await dialog.isVisible())) {
    const back = page.getByRole("button", { name: "Back to your bots" });
    if (isNarrow(page) && (await back.isVisible())) await back.click();
    await openSettings(page);
  }
  await expect(dialog).toBeVisible();
  await dialog.getByTestId(`settings-nav-${id}`).click();
  return dialog;
}

async function closeSettings(page: Page, bot?: string): Promise<void> {
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(settingsDialog(page)).toBeHidden({ timeout: 1_000 });
  }).toPass();
  if (bot) await openBot(page, bot);
}

async function useScheme(page: Page, scheme: "dark" | "light"): Promise<void> {
  const dialog = await openPane(page, "appearance");
  await dialog.getByRole("radio", { name: scheme === "light" ? "Light" : "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", scheme);
}

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  const width = page.viewportSize()?.width ?? 1440;
  const scheme = await page.locator("html").getAttribute("data-scheme");
  await page.screenshot({
    path: `${SHOTS}/${name}-${scheme}-${width}.png`,
    animations: "disabled",
  });
}

function noOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

async function pick(page: Page, scope: Locator, label: string, option: string): Promise<void> {
  await scope.getByRole("combobox", { name: label }).click();
  await page.getByRole("option", { name: option, exact: true }).click();
}

test("@widths skills: the starters, a new skill, one from a file, delete, and a bot's switch", async ({
  page,
  daemon,
}) => {
  await finishFirstRun(page, daemon);
  const dialog = await openPane(page, "skills");
  const pane = dialog.getByTestId("skills-pane");
  await expect(pane.getByTestId("skill-row-small-steps")).toBeVisible();
  await expect(pane.getByText("Small steps", { exact: true })).toBeVisible();
  await expect(pane.getByTestId("skill-row-release-notes")).toContainText("Starter");

  // A new skill from the editor.
  await pane.getByTestId("skill-new").click();
  const editor = page.getByRole("dialog", { name: "New skill" });
  await editor.getByTestId("skill-save").click();
  await expect(editor.getByTestId("skill-error")).toHaveText("Give the skill a name.");
  await editor.getByTestId("skill-name").fill("Meeting notes");
  await editor.getByTestId("skill-summary").fill("Turn meeting notes into actions with owners.");
  await editor.getByTestId("skill-instructions").fill("1. List each action.\n2. Name an owner.");
  await editor.getByTestId("skill-save").click();
  await expect(editor).toBeHidden();
  await expect(pane.getByTestId("skill-row-meeting-notes")).toContainText(
    "Turn meeting notes into actions with owners.",
  );

  // One from a Markdown file.
  await pane.getByTestId("skill-file-input").setInputFiles({
    name: "brief.md",
    mimeType: "text/markdown",
    buffer: Buffer.from(
      "# Campaign check\nCheck a campaign brief before it goes out.\n\n- Goal.\n",
    ),
  });
  await expect(pane.getByTestId("skill-row-campaign-check")).toBeVisible();
  // A file with no name is refused, in words, beside the button.
  await pane.getByTestId("skill-file-input").setInputFiles({
    name: "empty.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("no heading here"),
  });
  await expect(pane.getByTestId("skill-add-error")).toContainText("SKILL.md needs a name");

  for (const scheme of ["dark", "light"] as const) {
    if (scheme === "light") {
      await useScheme(page, "light");
      await dialog.getByTestId("settings-nav-skills").click();
    }
    await expect(pane.getByTestId("skill-row-meeting-notes")).toBeVisible();
    await shot(page, "skills-pane");
  }
  expect(await noOverflow(page)).toBeLessThanOrEqual(0);

  // Edit, then delete with the second step.
  await pane.getByTestId("skill-edit-meeting-notes").click();
  const edit = page.getByRole("dialog", { name: "Edit skill" });
  await expect(edit.getByTestId("skill-instructions")).toHaveValue(
    "1. List each action.\n2. Name an owner.",
  );
  await shot(page, "skill-editor");
  await edit.getByTestId("skill-delete").click();
  await edit.getByTestId("skill-delete-confirm").click();
  await expect(edit).toBeHidden();
  await expect(pane.getByTestId("skill-row-meeting-notes")).toHaveCount(0);

  // Kivo's details: every skill starts off; switch one on.
  await closeSettings(page, "Kivo");
  await page.getByRole("button", { name: /Open details/ }).click();
  const slot = page.getByTestId("details-slot-skills");
  await slot.scrollIntoViewIfNeeded();
  const toggle = slot.getByRole("switch", { name: "Let Kivo use Small steps" });
  await expect(toggle).not.toBeChecked();
  await toggle.click();
  await expect(toggle).toBeChecked();
  await shot(page, "bot-skills");
});

test("@widths a workflow: three steps, a schedule, a review sent back once, then approved", async ({
  page,
  daemon,
}) => {
  await finishFirstRun(page, daemon);
  await createBot(page, { name: "Scout" });
  const dialog = await openPane(page, "workflows");
  const pane = dialog.getByTestId("workflows-pane");
  await expect(pane.getByText("No workflows yet.")).toBeVisible();

  await pane.getByTestId("workflow-new").click();
  const editor = page.getByRole("dialog", { name: "New workflow" });
  await editor.getByTestId("workflow-name").fill("Hello chain");
  await pick(page, editor, "Bot for step 1", "Kivo");
  await editor.getByTestId("workflow-step-0-instruction").fill("/mock hello first");
  await editor.getByTestId("workflow-add-bot").click();
  await pick(page, editor, "Bot for step 2", "Scout");
  await editor.getByTestId("workflow-step-1-instruction").fill("/mock hello second");
  await editor.getByTestId("workflow-add-review").click();
  await editor.getByTestId("workflow-step-2-instruction").fill("Check the greeting.");
  await expect(editor.getByTestId("workflow-add-review")).toBeDisabled();
  await pick(page, editor, "When it runs", "Every weekday");
  await shot(page, "workflow-editor");
  await editor.getByTestId("workflow-save").click();
  await expect(editor).toBeHidden();

  const row = pane.locator('[data-testid^="workflow-row-"]');
  await expect(row).toContainText("3 steps");
  await expect(row.getByTestId("workflow-schedule")).toContainText("Monday through Friday");

  await pane.getByRole("button", { name: "Run Hello chain now" }).click();
  const run = pane.locator('[data-testid^="workflow-run-"][data-status]').first();
  await expect(run).toHaveAttribute("data-status", "waiting_review", { timeout: 30_000 });
  await expect(run.getByTestId("workflow-run-step-0")).toHaveAttribute("data-status", "done");
  await expect(run.getByTestId("workflow-run-step-2")).toContainText("Waiting for you");
  await expect(run).toContainText("Step 2: Scout");
  for (const scheme of ["dark", "light"] as const) {
    if (scheme === "light") {
      await useScheme(page, "light");
      await dialog.getByTestId("settings-nav-workflows").click();
    }
    await expect(run).toBeVisible();
    await shot(page, "workflows-pane");
  }
  expect(await noOverflow(page)).toBeLessThanOrEqual(0);

  // The card waits in Scout's chat. Send it back once with a note.
  await closeSettings(page, "Scout");
  const log = chatLog(page, "Scout");
  const card = log.getByTestId("review-card").last();
  await expect(card).toHaveAttribute("data-status", "pending");
  await expect(card).toContainText("Review step 2");
  await expect(card).toContainText('You wrote: "second"');
  await shot(page, "review-card");
  await card.getByTestId("review-card-send-back").click();
  await card.getByTestId("review-card-note").fill("Say it twice.");
  await card.getByTestId("review-card-send").click();
  await expect(log.getByTestId("review-card").first()).toContainText("Sent back: Say it twice.");

  // Step 2 runs again, and a new card asks. Approve ends the run.
  await expect(log.getByTestId("review-card")).toHaveCount(2, { timeout: 30_000 });
  const second = log.getByTestId("review-card").last();
  await expect(second).toHaveAttribute("data-status", "pending");
  await second.getByTestId("review-card-approve").click();
  await expect(second.getByTestId("review-card-decided")).toHaveText(
    "Approved. The workflow goes on.",
  );
  await shot(page, "review-card-decided");

  const again = await openPane(page, "workflows");
  const finished = again.locator('[data-testid^="workflow-run-"][data-status]').first();
  await expect(finished).toHaveAttribute("data-status", "completed");
  await expect(finished.getByTestId("workflow-run-step-1")).toContainText("Ran 2 times");

  // A step's Open chat link goes to that run in the bot's chat.
  await finished.getByRole("button", { name: "Open step 1 in Kivo's chat" }).click();
  await expect(settingsDialog(page)).toBeHidden();
  await expect(
    chatLog(page, "Kivo").getByText(/Workflow "Hello chain", step 1 of 3/),
  ).toBeVisible();
});

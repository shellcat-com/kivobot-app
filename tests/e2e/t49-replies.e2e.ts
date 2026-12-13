import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Locator, Page } from "@playwright/test";
import {
  chatLog,
  composer,
  finishFirstRun,
  isNarrow,
  openBot,
  openSettings,
  send,
} from "./support/app";
import { expect, test } from "./support/fixtures";

// T49 (UI round 3): replies that read well. Short replies stay bubbles; long or structured
// ones are set as a document with the bot's avatar, name, and time above. Note boxes,
// checklists, number tables, and code without a language. The run footer, Try again, Show
// more on your own long messages, and the changed files with Open and Show in Finder (the
// test daemon says what it would open instead of opening it). Screenshots in .artifacts/t49/.

const SHOTS = resolve(import.meta.dirname, "../../.artifacts/t49");

async function shot(page: Page, name: string, target?: Locator): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(250);
  const path = join(SHOTS, `${name}.png`);
  if (target) await target.screenshot({ path, animations: "disabled" });
  else await page.screenshot({ path, animations: "disabled" });
}

async function useScheme(page: Page, scheme: "light" | "dark"): Promise<void> {
  const back = page.getByRole("button", { name: "Back to your bots" });
  if (isNarrow(page) && (await back.isVisible())) await back.click();
  await openSettings(page);
  const dialog = page.getByRole("dialog", { name: /^Settings/ });
  await dialog.getByTestId("settings-nav-appearance").click();
  await dialog.getByRole("radio", { name: scheme === "light" ? "Light" : "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", scheme);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await openBot(page, "Kivo");
}

function noOverflow(page: Page): Promise<number> {
  return page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
}

const replies = (page: Page) => chatLog(page, "Kivo").getByTestId("bot-message");

/** Scrolls a row into view. A virtualised row can be redrawn mid-scroll, so it tries again. */
async function reveal(target: Locator): Promise<void> {
  await expect(async () => {
    await target.scrollIntoViewIfNeeded({ timeout: 2_000 });
  }).toPass({ timeout: 10_000 });
}

/** The last line of each mock reply shape, to find the reply in a virtualised chat. */
const ENDS: Record<string, string> = {
  short: "Nothing else needs your attention.",
  long: "Shall I write the release note now?",
  table: "Team fits a group of ten best.",
  note: "A plain quote stays a quiet line at the side.",
  checklist: "Remove the old folder",
  code: "bun run dev",
};

/** Sends a mock reply and waits for it to finish. Returns the newest reply of that shape. */
async function reply(page: Page, shape: string): Promise<Locator> {
  await send(page, "Kivo", `/mock reply ${shape}`);
  const added = replies(page)
    .filter({ hasText: ENDS[shape] ?? shape })
    .last();
  await expect(added).toHaveAttribute("data-streaming", "false", { timeout: 20_000 });
  await reveal(added);
  return added;
}

test("@widths each reply shape takes its layout and styles", async ({ page, daemon }) => {
  const width = page.viewportSize()?.width ?? 1440;
  const wide = width === 1440;
  await finishFirstRun(page, daemon);

  for (const scheme of ["dark", "light"] as const) {
    if (scheme === "light") await useScheme(page, "light");
    const suffix = scheme === "dark" ? "" : "-light";

    // A three-line reply is a tinted bubble with no header.
    const short = await reply(page, "short");
    await expect(short).toHaveAttribute("data-layout", "bubble");
    await expect(short.getByTestId("reply-header")).toHaveCount(0);
    await expect(short.locator('[style*="-soft)"]')).toHaveCount(1);
    await expect(short.getByTestId("run-footer")).toHaveText(/^Took (?:under 1|\d+) s$/);
    if (wide) await shot(page, `bubble-${scheme}`, short);

    // A reply with headings is a document: avatar, name, and time above, no tint.
    const long = await reply(page, "long");
    await expect(long).toHaveAttribute("data-layout", "document");
    const header = long.getByTestId("reply-header");
    await expect(header).toContainText("Kivo");
    await expect(header.locator("time")).toBeVisible();
    await expect(long.locator('[style*="-soft)"]')).toHaveCount(0);
    // A heading's id starts with its message's id, so two replies never share one.
    const done = long.locator('[id$="-h-what-is-done"]');
    await expect(done).toHaveText("What is done");
    await expect(long.locator('[id$="-h-next-step"]')).toBeVisible();
    await expect(chatLog(page, "Kivo").locator("#h-what-is-done")).toHaveCount(0);
    const ids = await chatLog(page, "Kivo")
      .locator("[id]")
      .evaluateAll((nodes) => nodes.map((n) => n.id).filter((id) => id.includes("-h-")));
    expect(new Set(ids).size).toBe(ids.length);
    // Mock A is a local provider, so no cost; the two file reads count as tools.
    await expect(long.getByTestId("run-footer")).toHaveText(/^Took (?:under 1|\d+) s · 2 tools$/);
    await reveal(done);
    await shot(page, wide ? `document-${scheme}` : `w${width}${suffix}`);
    if (wide) await shot(page, `w1440${suffix}`);

    const table = await reply(page, "table");
    await expect(table).toHaveAttribute("data-layout", "document");
    await expect(table.getByRole("columnheader", { name: "Price per month" })).toHaveCSS(
      "text-align",
      "right",
    );
    await expect(table.getByRole("columnheader", { name: "Plan" })).toHaveCSS("text-align", "left");
    await expect(table.getByRole("cell", { name: "$199.00" })).toHaveCSS("text-align", "right");
    await expect(table.getByRole("cell", { name: "Business" })).not.toHaveCSS(
      "text-align",
      "right",
    );
    await expect(table.getByTestId("reply-table")).toHaveCSS("overflow-x", "auto");
    // The table scrolls inside its own box; the page does not.
    expect(await noOverflow(page)).toBeLessThanOrEqual(0);
    await shot(page, wide ? `table${suffix}` : `w${width}-table${suffix}`, table);

    const notes = await reply(page, "note");
    for (const kind of ["note", "tip", "important", "warning"]) {
      await expect(notes.locator(`[data-callout="${kind}"]`)).toBeVisible();
    }
    await expect(notes.locator('[data-callout="tip"]')).toContainText("Tip");
    await expect(notes.locator('[data-callout="tip"]')).not.toContainText("[!TIP]");
    await expect(notes.locator("blockquote")).toContainText("A plain quote");
    await shot(page, wide ? `notes${suffix}` : `w${width}-notes${suffix}`, notes);

    const checklist = await reply(page, "checklist");
    await expect(checklist.locator('[data-testid="task-box"][data-checked="true"]')).toHaveCount(2);
    await expect(checklist.locator('[data-testid="task-box"][data-checked="false"]')).toHaveCount(
      2,
    );
    await expect(checklist.locator("input")).toHaveCount(0);
    await expect(checklist.getByText("Not done:").first()).toBeAttached();
    if (wide) await shot(page, `checklist${suffix}`, checklist);

    const code = await reply(page, "code");
    await expect(code).toHaveAttribute("data-layout", "bubble");
    await expect(code.getByTestId("code-block").locator("figcaption")).toContainText("Code");
    if (wide) {
      await shot(page, `code${suffix}`, code);
      await code.hover();
      await shot(page, `footer${suffix}`, code);
    }
    expect(await noOverflow(page)).toBeLessThanOrEqual(0);
  }
});

test("a streaming reply starts as a bubble and switches to a document once", async ({
  page,
  daemon,
}) => {
  await finishFirstRun(page, daemon);
  await send(page, "Kivo", "/mock reply stream-long");
  const live = replies(page).last();
  await expect(live).toHaveAttribute("data-streaming", "true", { timeout: 20_000 });
  await expect(live).toHaveAttribute("data-layout", "bubble");
  // No footer and no actions while it streams.
  await expect(live.getByTestId("run-footer")).toHaveCount(0);
  await expect(live.getByRole("toolbar")).toHaveCount(0);

  // Record every layout the reply shows from here on.
  await chatLog(page, "Kivo").evaluate((log) => {
    const seen: string[] = [];
    (window as unknown as { __layouts: string[] }).__layouts = seen;
    const note = () => {
      const all = log.querySelectorAll('[data-testid="bot-message"]');
      const last = all[all.length - 1];
      const layout = last?.getAttribute("data-layout");
      if (layout && seen.at(-1) !== layout) seen.push(layout);
    };
    note();
    new MutationObserver(note).observe(log, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["data-layout"],
    });
  });
  await shot(page, "stream-bubble");
  await expect(live).toHaveAttribute("data-layout", "document", { timeout: 20_000 });
  await expect(live).toHaveAttribute("data-streaming", "false", { timeout: 20_000 });
  const layouts = await page.evaluate(
    () => (window as unknown as { __layouts: string[] }).__layouts,
  );
  expect(layouts).toEqual(["bubble", "document"]);
  await expect(live.getByTestId("run-footer")).toBeVisible();
});

test("the footer shows a cost only for a provider billed per token", async ({ page, daemon }) => {
  // Mock A bills per token for this test only.
  process.env.KIVOBOT_MOCK_BILLING = "mock-a=api_key";
  try {
    await daemon.restart();
    await finishFirstRun(page, daemon);
    const short = await reply(page, "short");
    await expect(short.getByTestId("run-footer")).toHaveText(/^Took (?:under 1|\d+) s · \$0\.04$/);
    await expect(replies(page).last().getByTestId("run-footer")).toBeVisible();
  } finally {
    delete process.env.KIVOBOT_MOCK_BILLING;
  }
});

test("Try again runs the same message once more, from the last reply only", async ({
  page,
  daemon,
}) => {
  await finishFirstRun(page, daemon);
  const first = await reply(page, "short");
  const second = await reply(page, "checklist");
  await first.hover();
  await expect(first.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await second.hover();
  const actions = second.getByRole("toolbar");
  const labels = await actions
    .getByRole("button")
    .evaluateAll((buttons) => buttons.map((b) => b.getAttribute("aria-label")));
  expect(labels[0]).toBe("Copy");
  expect(labels[1]).toBe("Try again");
  expect(labels).not.toContain("Retry");
  await shot(page, "actions", second);
  const before = await replies(page).count();
  await actions.getByRole("button", { name: "Try again" }).click();
  await expect(replies(page)).toHaveCount(before + 1, { timeout: 20_000 });
  const again = replies(page).last();
  await expect(again).toHaveAttribute("data-streaming", "false", { timeout: 20_000 });
  await expect(again.locator('[data-testid="task-box"]')).toHaveCount(4);
  // Only the newest reply offers it now.
  const older = replies(page).filter({ hasText: "Remove the old folder" }).first();
  await older.hover();
  await expect(older.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await again.hover();
  await expect(again.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("@widths your own long message folds behind Show more", async ({ page, daemon }) => {
  const width = page.viewportSize()?.width ?? 1440;
  await finishFirstRun(page, daemon);
  const lines = Array.from({ length: 20 }, (_, i) => `Line ${i + 1} of my notes.`);
  const text = `/mock reply short\n${lines.join("\n")}`;
  const before = await replies(page).count();
  const box = composer(page, "Kivo");
  await box.fill(text);
  await box.press("Enter");
  const mine = chatLog(page, "Kivo").getByTestId("user-message").last();
  const toggle = mine.getByTestId("show-more");
  await expect(toggle).toHaveText("Show more");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  // The whole text is in the page for search and copy, while only the first lines show.
  await expect(mine).toContainText("Line 20 of my notes.");
  const folded = await mine
    .locator("p")
    .first()
    .evaluate((el) => el.getBoundingClientRect().height);
  await expect(replies(page)).toHaveCount(before + 1, { timeout: 20_000 });
  if (width === 1440) await shot(page, "show-more", mine);
  await toggle.click();
  await expect(toggle).toHaveText("Show less");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const open = await mine
    .locator("p")
    .first()
    .evaluate((el) => el.getBoundingClientRect().height);
  expect(open).toBeGreaterThan(folded * 2);
  if (width === 1440) await shot(page, "show-less", mine);
  await toggle.click();
  await expect(toggle).toHaveText("Show more");

  // A short message has no toggle.
  await send(page, "Kivo", "/mock reply short");
  await expect(
    chatLog(page, "Kivo").getByTestId("user-message").last().getByTestId("show-more"),
  ).toHaveCount(0);
  expect(await noOverflow(page)).toBeLessThanOrEqual(0);
});

test("Show more stays open after the message scrolls out of the page", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  const lines = Array.from({ length: 20 }, (_, i) => `Line ${i + 1} of my notes.`);
  const box = composer(page, "Kivo");
  await box.fill(`/mock reply short\n${lines.join("\n")}`);
  await box.press("Enter");
  const mine = chatLog(page, "Kivo")
    .getByTestId("user-message")
    .filter({ hasText: "Line 20 of my notes." });
  await mine.getByTestId("show-more").click();
  await expect(mine.getByTestId("show-more")).toHaveText("Show less");

  // Long replies push it far above the view, until the chat takes its row off the page.
  for (let i = 0; i < 8 && (await mine.count()) > 0; i++) await reply(page, "long");
  await expect(mine).toHaveCount(0);

  // Back at the top the row is drawn again, and it is still open.
  const log = chatLog(page, "Kivo");
  await expect(async () => {
    await log.evaluate((el) => el.scrollTo({ top: 0 }));
    await expect(mine).toHaveCount(1, { timeout: 1_000 });
  }).toPass({ timeout: 15_000 });
  await expect(mine.getByTestId("show-more")).toHaveText("Show less");
  await expect(mine.getByTestId("show-more")).toHaveAttribute("aria-expanded", "true");
  await expect(mine.locator("p").first()).not.toHaveAttribute("data-folded", "true");
});

test("@widths changed files open, show in Finder, and a deleted one says so", async ({
  page,
  daemon,
}) => {
  const width = page.viewportSize()?.width ?? 1440;
  await finishFirstRun(page, daemon);
  const workspace = join(daemon.workspaceDir, "kivo");
  mkdirSync(workspace, { recursive: true });
  writeFileSync(join(workspace, "README.md"), "# Demo\n");
  writeFileSync(join(workspace, "old.txt"), "old\n");

  await send(page, "Kivo", "/mock files");
  const note = chatLog(page, "Kivo")
    .locator('[data-note="files_changed"]')
    .filter({ hasText: "Changed 3 files" });
  await expect(note).toBeVisible({ timeout: 20_000 });
  const rows = note.getByTestId("changed-file");
  await expect(rows).toHaveCount(3);
  // Undo stays the note's main action.
  await expect(note.getByTestId("files-undo")).toBeVisible();

  const deleted = rows.filter({ hasText: "old.txt" });
  await expect(deleted).toContainText("Deleted");
  await expect(deleted.getByRole("button")).toHaveCount(0);

  const readme = rows.filter({ hasText: "README.md" });
  await readme.getByRole("button", { name: "Open README.md" }).click();
  await expect.poll(() => daemon.log).toContain("workspace.reveal open README.md");
  await readme.getByRole("button", { name: "Show README.md in Finder" }).click();
  await expect.poll(() => daemon.log).toContain("workspace.reveal reveal README.md");
  await expect(note.getByRole("alert")).toHaveCount(0);
  expect(existsSync(join(workspace, "notes/plan.md"))).toBe(true);
  expect(await noOverflow(page)).toBeLessThanOrEqual(0);
  await reveal(note);
  await shot(page, width === 1440 ? "files-changed" : `files-changed-w${width}`, note);
});

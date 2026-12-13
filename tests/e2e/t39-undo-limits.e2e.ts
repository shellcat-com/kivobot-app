import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Locator, Page } from "@playwright/test";
import {
  chatLog,
  composer,
  createBot,
  finishFirstRun,
  isNarrow,
  openBot,
  openSettings,
  rosterRow,
  send,
} from "./support/app";
import { expect, test } from "./support/fixtures";

// T39 (M2): Undo and spending limits. Undo a run's file changes from its chat (with a
// preview, and Redo), the 10-second Undo notice of a KivoBot action and Recent changes in
// Settings → Data, and spending limits in Settings → Usage with the card that holds a run.

const SHOTS = resolve(import.meta.dirname, "../../.artifacts/t39");

function settingsDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: /^Settings/ });
}

async function openPane(page: Page, id: string): Promise<Locator> {
  const dialog = settingsDialog(page);
  if (!(await dialog.isVisible())) {
    // On a phone, Settings is in the bottom bar of the roster.
    const back = page.getByRole("button", { name: "Back to your bots" });
    if (isNarrow(page) && (await back.isVisible())) await back.click();
    await openSettings(page);
  }
  await expect(dialog).toBeVisible();
  await dialog.getByTestId(`settings-nav-${id}`).click();
  return dialog;
}

/** Closes Settings, then on a phone goes back into the bot's chat. */
async function closeSettings(page: Page, bot?: string): Promise<void> {
  // A notice on screen takes the first Esc.
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(settingsDialog(page)).toBeHidden({ timeout: 1_000 });
  }).toPass();
  if (bot) await openBot(page, bot);
}

async function useScheme(page: Page, scheme: "dark" | "light", bot?: string): Promise<void> {
  const dialog = await openPane(page, "appearance");
  await dialog.getByRole("radio", { name: scheme === "light" ? "Light" : "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", scheme);
  await closeSettings(page, bot);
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

test("@widths undo a run's file changes from its chat, then redo them", async ({
  page,
  daemon,
}) => {
  await finishFirstRun(page, daemon);
  const workspace = join(daemon.workspaceDir, "kivo");
  mkdirSync(workspace, { recursive: true });
  writeFileSync(join(workspace, "README.md"), "# Demo\n");
  writeFileSync(join(workspace, "old.txt"), "old\n");

  await send(page, "Kivo", "/mock files");
  const log = chatLog(page, "Kivo");
  const changed = log.locator('[data-note="files_changed"]').filter({ hasText: "Changed 3 files" });
  await expect(changed).toBeVisible({ timeout: 20_000 });
  expect(existsSync(join(workspace, "old.txt"))).toBe(false);

  // The preview lists each file and what happens to it.
  await changed.getByTestId("files-undo").click();
  const dialog = page.getByRole("dialog", { name: "Undo this run's file changes" });
  await expect(dialog).toBeVisible();
  const rows = dialog.getByTestId("files-preview-row");
  await expect(rows).toHaveCount(3);
  await expect(dialog.getByText("README.md")).toBeVisible();
  await expect(rows.filter({ hasText: "notes/plan.md" })).toContainText("Is removed");
  await expect(rows.filter({ hasText: "old.txt" })).toContainText("Comes back");
  await expect(rows.filter({ hasText: "README.md" })).toContainText("Changes back");
  expect(await noOverflow(page)).toBeLessThanOrEqual(0);
  await shot(page, "files-preview");
  await dialog.getByTestId("files-confirm").click();
  await expect(dialog).toBeHidden();

  const putBack = log
    .locator('[data-note="files_changed"]')
    .filter({ hasText: "Put back 3 files" });
  await expect(putBack).toBeVisible();
  await expect(changed.getByTestId("files-state")).toHaveText("Undone.");
  expect(readFileSync(join(workspace, "README.md"), "utf8")).toBe("# Demo\n");
  expect(readFileSync(join(workspace, "old.txt"), "utf8")).toBe("old\n");
  expect(existsSync(join(workspace, "notes"))).toBe(false);
  await shot(page, "files-undone");

  // Redo brings the run's changes back, and the run's Undo is offered again.
  await putBack.getByTestId("files-redo").click();
  const redo = page.getByRole("dialog", { name: "Redo this run's file changes" });
  await expect(redo.getByTestId("files-preview-row")).toHaveCount(3);
  await redo.getByTestId("files-confirm").click();
  await expect(redo).toBeHidden();
  await expect(putBack.getByTestId("files-state")).toHaveText("Redone.");
  await expect(changed.getByTestId("files-undo")).toBeVisible();
  expect(existsSync(join(workspace, "notes/plan.md"))).toBe(true);
  expect(existsSync(join(workspace, "old.txt"))).toBe(false);

  await useScheme(page, "light", "Kivo");
  await expect(composer(page, "Kivo")).toBeVisible();
  await changed.scrollIntoViewIfNeeded();
  await shot(page, "files-redone");
});

test("a KivoBot action gets a 10-second Undo and a line in Recent changes", async ({
  page,
  daemon,
}) => {
  await finishFirstRun(page, daemon);
  const rename = async (from: string, to: string) => {
    await rosterRow(page, from).click({ button: "right" });
    await page.getByTestId("bot-menu").getByRole("menuitem", { name: "Rename…" }).click();
    const dialog = page.getByRole("dialog", { name: `Rename ${from}` });
    await dialog.getByTestId("rename-field").fill(to);
    await dialog.getByTestId("rename-field").press("Enter");
    await expect(dialog).toBeHidden();
    await expect(rosterRow(page, to)).toBeVisible();
  };

  await rename("Kivo", "Max");
  const notice = page.locator("ol > li").filter({ hasText: "Renamed Kivo to Max" });
  await expect(notice).toBeVisible();
  await expect(notice.getByRole("button", { name: "Undo" })).toBeVisible();
  await shot(page, "undo-notice");
  await notice.getByRole("button", { name: "Undo" }).click();
  await expect(rosterRow(page, "Kivo")).toBeVisible();
  await expect(
    page.locator("ol > li").filter({ hasText: "Undone: Renamed Kivo to Max" }),
  ).toBeVisible();

  // Recent changes keeps it, marked as undone, and offers Undo for the next one.
  await rename("Kivo", "Ada");
  const data = await openPane(page, "data");
  const recent = data.getByTestId("recent-changes");
  await expect(recent.getByText("Renamed Kivo to Max")).toBeVisible();
  await expect(
    recent.locator("[data-settings-row]").filter({ hasText: "Renamed Kivo to Max" }),
  ).toContainText("Undone");
  const ada = recent.locator("[data-settings-row]").filter({ hasText: "Renamed Kivo to Ada" });
  await ada.getByTestId("change-undo").click();
  await expect(ada).toContainText("Undone");
  await expect(ada.getByTestId("change-undo")).toHaveCount(0);
  await closeSettings(page);
  await expect(rosterRow(page, "Kivo")).toBeVisible();

  for (const scheme of ["dark", "light"] as const) {
    if (scheme === "light") await useScheme(page, "light");
    const pane = await openPane(page, "data");
    await pane.getByTestId("recent-changes").scrollIntoViewIfNeeded();
    await shot(page, "recent-changes");
  }
});

test.describe("spending limits", () => {
  test("@widths a provider over its limit holds the run with a card", async ({ page, daemon }) => {
    // Mock B bills per token for this test only, so its cost counts.
    process.env.KIVOBOT_MOCK_BILLING = "mock-b=api_key";
    try {
      await daemon.restart();
      await finishFirstRun(page, daemon);
      await createBot(page, { name: "Bea", runsOn: "Mock B" });
      await send(page, "Bea", "/mock cost 3");
      await expect(chatLog(page, "Bea").getByText("This reply cost $3.00.")).toBeVisible({
        timeout: 20_000,
      });

      // Settings → Usage: only Mock B is listed; set its daily limit to $2.
      const usage = await openPane(page, "usage");
      const limits = usage.getByTestId("spending-limits");
      await expect(limits).toContainText("Mock B");
      await expect(limits).not.toContainText("Mock A");
      await expect(limits).toContainText("Spent today: $3.00.");
      const daily = limits.getByTestId("spending-daily-mock-b");
      await daily.fill("2");
      await daily.press("Enter");
      await expect(limits.getByText("Saved.")).toBeVisible();
      await daily.fill("abc");
      await daily.press("Enter");
      await expect(limits.getByRole("alert")).toHaveText(
        "Enter an amount above 0, or leave it empty for no limit.",
      );
      await daily.fill("2");
      await daily.press("Enter");
      expect(await noOverflow(page)).toBeLessThanOrEqual(0);
      await limits.scrollIntoViewIfNeeded();
      await shot(page, "usage-limits");
      await closeSettings(page, "Bea");

      // The next run waits with a card.
      await send(page, "Bea", "Say hello");
      const card = chatLog(page, "Bea").getByTestId("limit-card");
      await expect(card).toBeVisible({ timeout: 20_000 });
      await expect(card).toContainText("Mock B has spent $3.00 of its $2.00 daily limit.");
      await expect(card).toHaveAttribute("data-status", "pending");
      await expect(card).toContainText("Limits stop new runs only.");
      // The roster marks the bot as needing you while its run waits.
      if (!isNarrow(page)) await expect(rosterRow(page, "Bea")).toContainText("Needs you");
      await shot(page, "limit-card");
      await card.getByRole("button", { name: "Run once anyway" }).click();
      await expect(card).toContainText("You let this run go over the limit.");
      if (!isNarrow(page)) await expect(rosterRow(page, "Bea")).not.toContainText("Needs you");
      await expect(chatLog(page, "Bea").getByText(/You wrote: "Say hello"/)).toBeVisible({
        timeout: 20_000,
      });

      // The next one waits again; Raise limit opens Usage, and the run goes on.
      await send(page, "Bea", "Say more");
      const second = chatLog(page, "Bea").locator(
        '[data-testid="limit-card"][data-status="pending"]',
      );
      await expect(second).toBeVisible({ timeout: 20_000 });
      await second.getByRole("button", { name: "Raise limit" }).click();
      const pane = settingsDialog(page);
      await expect(pane.getByTestId("settings-nav-usage")).toHaveAttribute("aria-current", "page");
      const box = pane.getByTestId("spending-daily-mock-b");
      await box.fill("10");
      await box.press("Enter");
      await expect(pane.getByTestId("spending-limits").getByText("Saved.")).toBeVisible();
      await closeSettings(page, "Bea");
      await expect(chatLog(page, "Bea").getByText(/You wrote: "Say more"/)).toBeVisible({
        timeout: 20_000,
      });
      await expect(
        chatLog(page, "Bea").getByText("The limit was raised, so the run went on."),
      ).toBeVisible();

      await useScheme(page, "light", "Bea");
      await chatLog(page, "Bea").getByTestId("limit-card").first().scrollIntoViewIfNeeded();
      await shot(page, "limit-card");
      const light = await openPane(page, "usage");
      await light.getByTestId("spending-limits").scrollIntoViewIfNeeded();
      await shot(page, "usage-limits");
    } finally {
      delete process.env.KIVOBOT_MOCK_BILLING;
    }
  });
});

test("a file changed again after the run stays unless ticked", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  const workspace = join(daemon.workspaceDir, "kivo");
  mkdirSync(workspace, { recursive: true });
  await send(page, "Kivo", "/mock files write a.txt from the run");
  const log = chatLog(page, "Kivo");
  const changed = log.locator('[data-note="files_changed"]').filter({ hasText: "Changed 1 file" });
  await expect(changed).toBeVisible({ timeout: 20_000 });
  writeFileSync(join(workspace, "a.txt"), "my later edit\n");

  await changed.getByTestId("files-undo").click();
  const dialog = page.getByRole("dialog", { name: "Undo this run's file changes" });
  const row = dialog.getByTestId("files-preview-row").filter({ hasText: "a.txt" });
  await expect(row).toHaveAttribute("data-stale", "true");
  await expect(row).toContainText("Changed since the run.");
  await expect(row).toContainText("Stays as it is");
  // Nothing would change until the edit is ticked.
  await expect(dialog.getByTestId("files-confirm")).toBeDisabled();
  await shot(page, "files-stale");
  await row.getByTestId("files-stale-tick").check();
  await expect(row).toContainText("Is removed");
  await dialog.getByTestId("files-confirm").click();
  await expect(dialog).toBeHidden();
  await expect(
    log.locator('[data-note="files_changed"]').filter({ hasText: "Put back 1 file" }),
  ).toBeVisible();
  expect(existsSync(join(workspace, "a.txt"))).toBe(false);
});

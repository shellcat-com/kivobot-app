import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Locator, Page, TestInfo } from "@playwright/test";
import {
  chatLog,
  composer,
  createBot,
  finishFirstRun,
  isNarrow,
  openBot,
  openSettings,
  send,
} from "./support/app";
import { axeSource, runAxe, summary } from "./support/axe";
import { expect, test } from "./support/fixtures";

// T46 item 5: an axe pass over the screens added in M2, in dark and light: the new Settings
// panes, Search chats, the model picker, Your menu, the undo preview, a group, the Screen tab,
// History, and the workflow editor. Every rule counts, moderate ones too: the tour fails on
// any violation, so a new one shows up in review. Results go to .artifacts/t46/axe/.

const OUT = resolve(import.meta.dirname, "../../.artifacts/t46/axe");

async function audit(
  page: Page,
  testInfo: TestInfo,
  name: string,
  options: { modalMenu?: boolean } = {},
): Promise<void> {
  const width = page.viewportSize()?.width ?? 1440;
  const key = `${name}-${width}`;
  const violations = await runAxe(page, OUT, key, options);
  testInfo.annotations.push({ type: "axe", description: `${key}: ${summary(violations)}` });
  expect
    .soft(
      violations.map((v) => `${v.id} (${v.impact})`),
      `axe on ${key}`,
    )
    .toEqual([]);
}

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
  // On a phone the panes are chips; on a wide screen, the rail.
  const nav = dialog.getByTestId(`settings-nav-${id}`).filter({ visible: true });
  await nav.first().click();
  await expect(dialog.getByTestId("settings-dialog")).toBeVisible();
  return dialog;
}

async function closeSettings(page: Page): Promise<void> {
  await expect(async () => {
    await page.keyboard.press("Escape");
    await expect(settingsDialog(page)).toBeHidden({ timeout: 1_000 });
  }).toPass();
}

async function useScheme(page: Page, scheme: "dark" | "light"): Promise<void> {
  if (scheme === "dark") return;
  const dialog = await openPane(page, "appearance");
  await dialog.getByRole("radio", { name: "Light" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", "light");
  await closeSettings(page);
}

async function waitIdle(page: Page): Promise<void> {
  await expect(page.getByTestId("composer-send")).toBeVisible({ timeout: 20_000 });
}

for (const scheme of ["dark", "light"] as const) {
  test(`@widths axe on the M2 Settings panes, ${scheme}`, async ({ page, daemon }, testInfo) => {
    test.skip(axeSource() === null, "axe-core is not installed. Set KIVO_AXE.");
    await finishFirstRun(page, daemon);
    await useScheme(page, scheme);
    await openBot(page, "Kivo");
    await send(page, "Kivo", "/mock hello Say hello");
    await waitIdle(page);
    for (const pane of [
      "usage",
      "notifications",
      "shortcuts",
      "data",
      "newBots",
      "skills",
      "workflows",
      "browser",
    ]) {
      const dialog = await openPane(page, pane);
      await expect(
        dialog.getByTestId("settings-where").or(dialog.getByRole("heading")).first(),
      ).toBeVisible();
      await page.waitForTimeout(200);
      await audit(page, testInfo, `pane-${pane}-${scheme}`);
    }

    // The workflow editor.
    const dialog = await openPane(page, "workflows");
    await dialog.getByTestId("workflow-new").click();
    const editor = page.getByRole("dialog", { name: "New workflow" });
    await expect(editor).toBeVisible();
    await audit(page, testInfo, `workflow-editor-${scheme}`);
    await page.keyboard.press("Escape");
    await expect(editor).toBeHidden();
    await closeSettings(page);
  });

  test(`@widths axe on search, the picker, Your menu, and History, ${scheme}`, async ({
    page,
    daemon,
  }, testInfo) => {
    test.skip(axeSource() === null, "axe-core is not installed. Set KIVO_AXE.");
    await finishFirstRun(page, daemon);
    await useScheme(page, scheme);
    await openBot(page, "Kivo");
    await send(page, "Kivo", "/mock hello Plan the quarterly review");
    await waitIdle(page);

    // Search chats with results.
    await page.keyboard.press("ControlOrMeta+Shift+f");
    const search = page.getByRole("dialog", { name: "Search chats" });
    await expect(search).toBeVisible();
    await search.getByTestId("search-input").pressSequentially("quarterly");
    await expect(search.getByTestId("search-hit").first()).toBeVisible();
    await audit(page, testInfo, `search-${scheme}`);
    await page.keyboard.press("Escape");
    await expect(search).toBeHidden();

    // The model picker.
    await page.getByTestId("model-picker").click();
    const picker = page
      .getByTestId("model-picker-panel")
      .or(page.getByTestId("model-picker-sheet"));
    await expect(picker.first()).toBeVisible();
    await audit(page, testInfo, `picker-${scheme}`);
    await page.keyboard.press("Escape");
    await expect(picker).toHaveCount(0);

    // Your menu.
    if (isNarrow(page)) await page.getByRole("button", { name: "Back to your bots" }).click();
    await page.getByTestId("your-menu").filter({ visible: true }).first().click();
    const menu = page.getByRole("menu", { name: "Your menu" });
    await expect(menu).toBeVisible();
    // The menu is modal: Tab does not leave it, so the page it hides cannot be reached.
    const focusInMenu = () => menu.evaluate((el) => el.contains(document.activeElement));
    expect(await focusInMenu()).toBe(true);
    await page.keyboard.press("Tab");
    await page.keyboard.press("Tab");
    await expect(menu).toBeVisible();
    expect(await focusInMenu()).toBe(true);
    await audit(page, testInfo, `your-menu-${scheme}`, { modalMenu: true });
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();

    // History in the details panel.
    await openBot(page, "Kivo");
    await page
      .getByRole("button", { name: /Open details/ })
      .first()
      .click();
    const history = page.getByTestId("details-slot-history");
    await history.scrollIntoViewIfNeeded();
    await expect(history.getByTestId("history-day")).toHaveCount(1);
    await audit(page, testInfo, `history-${scheme}`);
  });

  test(`@widths axe on the undo preview, ${scheme}`, async ({ page, daemon }, testInfo) => {
    test.skip(axeSource() === null, "axe-core is not installed. Set KIVO_AXE.");
    await finishFirstRun(page, daemon);
    await useScheme(page, scheme);
    await openBot(page, "Kivo");
    const workspace = join(daemon.workspaceDir, "kivo");
    mkdirSync(workspace, { recursive: true });
    writeFileSync(join(workspace, "README.md"), "# Demo\n");
    writeFileSync(join(workspace, "old.txt"), "old\n");
    await send(page, "Kivo", "/mock files");
    const changed = chatLog(page, "Kivo")
      .locator('[data-note="files_changed"]')
      .filter({ hasText: "Changed 3 files" });
    await expect(changed).toBeVisible({ timeout: 20_000 });
    await audit(page, testInfo, `files-note-${scheme}`);
    await changed.getByTestId("files-undo").click();
    const dialog = page.getByRole("dialog", { name: "Undo this run's file changes" });
    await expect(dialog.getByTestId("files-preview-row")).toHaveCount(3);
    await audit(page, testInfo, `undo-preview-${scheme}`);
  });

  test(`@widths axe on a group, ${scheme}`, async ({ page, daemon }, testInfo) => {
    test.skip(axeSource() === null, "axe-core is not installed. Set KIVO_AXE.");
    await finishFirstRun(page, daemon);
    await useScheme(page, scheme);
    await createBot(page, { name: "Scout", runsOn: "Mock B" });
    if (isNarrow(page)) await page.getByRole("button", { name: "Back to your bots" }).click();
    await page.getByTestId("new-group").click();
    const dialog = page.getByRole("dialog", { name: "New group" });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("textbox", { name: "Name" }).fill("Launch team");
    for (const name of ["Kivo", "Scout"]) {
      const row = dialog.getByTestId("group-member-option").filter({ hasText: name });
      await row.click();
      await expect(row.getByRole("checkbox")).toBeChecked();
    }
    await audit(page, testInfo, `group-new-${scheme}`);
    await dialog.getByRole("button", { name: "Create group" }).click();
    await expect(dialog).toBeHidden();
    const box = page.getByRole("textbox", { name: "Chat in Launch team" });
    await box.fill("/mock hello what is the plan");
    await box.press("Enter");
    const log = page.getByRole("log", { name: "Chat in Launch team" });
    await expect(log.getByText(/You wrote: "what is the plan"/)).toBeVisible({ timeout: 20_000 });
    await audit(page, testInfo, `group-chat-${scheme}`);
    if (isNarrow(page)) await page.getByRole("button", { name: "Back to your bots" }).click();
    await audit(page, testInfo, `group-roster-${scheme}`);
  });

  test(`axe on the Screen tab, ${scheme}`, async ({ page, daemon }, testInfo) => {
    test.skip(axeSource() === null, "axe-core is not installed. Set KIVO_AXE.");
    await finishFirstRun(page, daemon);
    await useScheme(page, scheme);
    const dialog = await openPane(page, "browser");
    const toggle = dialog.getByTestId("settings-screen");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-checked", "true");
    await closeSettings(page);
    await expect(composer(page, "Kivo")).toBeVisible();
    await page
      .getByRole("button", { name: /Open details/ })
      .first()
      .click();
    const panel = page.getByTestId("details-panel");
    await panel.getByRole("tab", { name: "Screen" }).click();
    await expect(page.getByTestId("screen-tab")).toBeVisible();
    await audit(page, testInfo, `screen-tab-${scheme}`);
  });
}

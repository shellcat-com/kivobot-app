import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import type { Locator, Page } from "@playwright/test";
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
import { expect, test } from "./support/fixtures";

// T35 (M2): Settings extras. Usage (limits, 30 days, per bot and program), Notifications
// (three switches, a test, the permission), Keyboard shortcuts (record, conflicts, reset),
// Data (paths, export, clear with Undo), and New bots (the create dialog starts from them).

const SHOTS = resolve(import.meta.dirname, "../../.artifacts/t35");

function settingsDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: /^Settings/ });
}

async function openPane(page: Page, id: string): Promise<Locator> {
  const dialog = settingsDialog(page);
  if (!(await dialog.isVisible())) await openSettings(page);
  await expect(dialog).toBeVisible();
  await dialog.getByTestId(`settings-nav-${id}`).click();
  return dialog;
}

async function closeSettings(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await expect(settingsDialog(page)).toBeHidden();
}

async function waitForReply(page: Page, bot: string, text: string): Promise<void> {
  await expect(chatLog(page, bot).getByText(text).first()).toBeVisible({ timeout: 20_000 });
}

/** A stand-in for the browser's Notification API that records what was shown. */
async function recordNotifications(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const shown: Array<{ title: string; body: string }> = [];
    (window as unknown as { __shown: typeof shown }).__shown = shown;
    class Recorded {
      static permission: NotificationPermission = "default";
      static async requestPermission(): Promise<NotificationPermission> {
        Recorded.permission = "granted";
        return "granted";
      }
      onclick: (() => void) | null = null;
      constructor(title: string, options?: { body?: string }) {
        shown.push({ title, body: options?.body ?? "" });
      }
      close() {}
    }
    (window as unknown as { Notification: unknown }).Notification = Recorded;
  });
}

function shown(page: Page): Promise<Array<{ title: string; body: string }>> {
  return page.evaluate(() => (window as unknown as { __shown: [] }).__shown);
}

async function useScheme(page: Page, scheme: "dark" | "light"): Promise<void> {
  const dialog = await openPane(page, "appearance");
  await dialog.getByRole("radio", { name: scheme === "light" ? "Light" : "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", scheme);
}

test("@widths the usage card opens Usage; each new pane in light and dark", async ({
  page,
  daemon,
}) => {
  mkdirSync(SHOTS, { recursive: true });
  const width = page.viewportSize()?.width ?? 1440;
  await finishFirstRun(page, daemon);
  await send(page, "Kivo", "/mock limits 62 31");
  await waitForReply(page, "Kivo", "Mock A reported its usage limits.");
  await send(page, "Kivo", "Say hello");
  await expect(chatLog(page, "Kivo").getByText("Say hello", { exact: true }).first()).toBeVisible();

  // Your menu's usage card opens the Usage pane.
  if (isNarrow(page)) {
    const back = page.getByRole("button", { name: "Back to your bots" });
    if (await back.isVisible()) await back.click();
  }
  await page.getByTestId("your-menu").filter({ visible: true }).first().click();
  await page.getByTestId("usage-summary").click();
  const dialog = settingsDialog(page);
  await expect(dialog.getByTestId("settings-nav-usage")).toHaveAttribute("aria-current", "page");
  const limits = dialog.getByTestId("usage-limits");
  await expect(limits.getByRole("img", { name: /^5-hour limit, 62% used/ })).toBeVisible();
  await expect(dialog.getByRole("img", { name: /^Runs per day, last 30 days/ })).toBeVisible();
  await expect(dialog.getByTestId("usage-by-bot")).toContainText("Kivo");
  await expect(dialog.getByTestId("usage-by-provider")).toContainText("Mock A");
  // The table under the chart holds the same numbers for a screen reader.
  await expect(dialog.getByRole("table", { name: "Runs and tokens per day" })).toBeAttached();
  // Sighted keyboard users can read the numbers too.
  const showTable = dialog.getByTestId("usage-show-table");
  await showTable.focus();
  await page.keyboard.press("Enter");
  await expect(showTable).toHaveAttribute("aria-expanded", "true");
  await expect(dialog.getByTestId("usage-day-table")).toBeVisible();
  await showTable.click();
  // Hidden again from sight, still there for a screen reader.
  await expect(dialog.getByTestId("usage-day-table")).toHaveClass(/sr-only/);
  await dialog.getByTestId("usage-metric-tokens").click();
  await expect(dialog.getByRole("img", { name: /^Tokens per day/ })).toBeVisible();
  // Nothing scrolls the page sideways.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  for (const scheme of ["dark", "light"] as const) {
    if (scheme === "light") await useScheme(page, "light");
    for (const id of ["usage", "notifications", "shortcuts", "data", "newBots"]) {
      const pane = await openPane(page, id);
      await expect(pane.getByTestId(`settings-nav-${id}`)).toHaveAttribute("aria-current", "page");
      if (id === "data") await expect(pane.getByTestId("data-size-database")).not.toBeEmpty();
      // Let the pane's own requests settle before the picture.
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${SHOTS}/${id}-${scheme}-${width}.png` });
    }
  }
});

test.describe("notifications", () => {
  // Slow mock runs, so each run ends and each question comes after the test has moved to
  // the other bot's chat: a notification only comes while you look elsewhere.
  test.use({ delayScale: 4 });

  test("notifications: switches, the permission in words, a test, and the three events", async ({
    page,
    daemon,
  }) => {
    await recordNotifications(page);
    await finishFirstRun(page, daemon);
    await createBot(page, { name: "Scout", runsOn: "Mock B" });

    const dialog = await openPane(page, "notifications");
    const permission = dialog.getByTestId("notify-permission");
    // Never asked on load.
    await expect(permission).toContainText("Not asked yet");
    await expect(dialog.getByTestId("notify-finished")).toHaveAttribute("aria-checked", "false");
    await expect(dialog.getByTestId("notify-needsYou")).toHaveAttribute("aria-checked", "true");
    await expect(dialog.getByTestId("notify-failed")).toHaveAttribute("aria-checked", "true");
    // Turning one on asks the browser.
    await dialog.getByTestId("notify-finished").click();
    await expect(dialog.getByTestId("notify-finished")).toHaveAttribute("aria-checked", "true");
    await expect(permission).toContainText("Allowed");
    await dialog.getByTestId("notify-test").click();
    await expect(dialog.getByTestId("notify-test-result")).toContainText("Sent");
    expect((await shown(page)).at(-1)?.title).toBe("KivoBot");
    await closeSettings(page);

    // Scout works while Kivo's chat is open: a notification when it finishes.
    await openBot(page, "Kivo");
    await page.evaluate(() => {
      (window as unknown as { __shown: unknown[] }).__shown.length = 0;
    });
    await openBot(page, "Scout");
    await composer(page, "Scout").fill("Say hello");
    await composer(page, "Scout").press("Enter");
    await openBot(page, "Kivo");
    await expect.poll(async () => (await shown(page)).map((n) => n.title)).toContain("Scout");
    const finished = (await shown(page)).find((n) => n.title === "Scout");
    expect(finished?.body.length).toBeGreaterThan(0);

    // Scout asks a question while you look at Kivo: needs you, and the tab title counts it.
    await page.evaluate(() => {
      (window as unknown as { __shown: unknown[] }).__shown.length = 0;
    });
    await openBot(page, "Scout");
    await composer(page, "Scout").fill("/mock question");
    await composer(page, "Scout").press("Enter");
    await openBot(page, "Kivo");
    await expect
      .poll(async () => (await shown(page)).map((n) => n.body))
      .toContain("Has a question for you");
    await expect(page).toHaveTitle(/^\(1\) /);

    // A run that fails.
    await page.evaluate(() => {
      (window as unknown as { __shown: unknown[] }).__shown.length = 0;
    });
    await send(page, "Kivo", "/mock crash");
    await openBot(page, "Scout");
    await expect
      .poll(async () => (await shown(page)).map((n) => n.title), { timeout: 20_000 })
      .toContain("Kivo");
    expect((await shown(page)).find((n) => n.title === "Kivo")?.body).toMatch(/^The run failed/);
    // Nothing at all while looking at the bot's own chat: the question card was for Scout.
    expect((await shown(page)).some((n) => n.title === "Scout")).toBe(false);
  });
});

test("keyboard shortcuts: record new keys, refuse a taken one, reset", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  const dialog = await openPane(page, "shortcuts");
  const palette = dialog.getByTestId("shortcut-palette");
  await expect(palette).toHaveText("⌘K");

  // Esc while recording cancels and leaves Settings open.
  await palette.click();
  await expect(palette).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await expect(palette).toHaveAttribute("aria-pressed", "false");
  await expect(dialog).toBeVisible();

  // A click anywhere else stops recording, so a later key press is not taken.
  await palette.click();
  await expect(palette).toHaveAttribute("aria-pressed", "true");
  await dialog.getByText("Click a shortcut, then press the new keys.").click();
  await expect(palette).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Meta+y");
  await expect(palette).toHaveText("⌘K");

  // Keys another shortcut uses are refused, with its name.
  await palette.click();
  await page.keyboard.press("Meta+b");
  await expect(dialog.getByTestId("shortcut-problem")).toContainText(
    "already used by “Open or close the team board”",
  );
  await expect(palette).toHaveText("⌘K");

  // New keys.
  await palette.click();
  await page.keyboard.press("Meta+Shift+P");
  await expect(palette).toHaveText("⌘⇧P");
  await expect(dialog.getByRole("button", { name: "Reset Command palette" })).toBeVisible();
  await closeSettings(page);

  // The palette follows the new keys, and the old ones do nothing.
  await page.keyboard.press("Meta+k");
  await expect(page.getByTestId("command-palette")).toBeHidden();
  await page.keyboard.press("Meta+Shift+P");
  await expect(page.getByTestId("command-palette")).toBeVisible();
  await page.keyboard.press("Escape");

  // The shortcuts dialog prints the user's keys.
  await page.keyboard.press("Meta+/");
  const keysDialog = page.getByRole("dialog", { name: "Keyboard shortcuts" });
  await expect(keysDialog).toContainText("⌘⇧P");
  await keysDialog.getByRole("button", { name: "Change shortcuts" }).click();
  await expect(settingsDialog(page).getByTestId("settings-nav-shortcuts")).toHaveAttribute(
    "aria-current",
    "page",
  );

  // Reset all.
  await settingsDialog(page).getByTestId("shortcuts-reset-all").click();
  await expect(settingsDialog(page).getByTestId("shortcut-palette")).toHaveText("⌘K");
  await closeSettings(page);
  await page.keyboard.press("Meta+k");
  await expect(page.getByTestId("command-palette")).toBeVisible();
});

test("data: paths and sizes, export a chat, clear it and undo", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  await send(page, "Kivo", "Say hello");
  await expect(chatLog(page, "Kivo").getByText("Say hello", { exact: true }).first()).toBeVisible();
  await expect(composer(page, "Kivo")).toBeEnabled();
  await page.waitForTimeout(1500);

  const dialog = await openPane(page, "data");
  await expect(dialog.getByTestId("data-path-data")).not.toBeEmpty();
  await expect(dialog.getByTestId("data-size-database")).toHaveText(/\d+(\.\d)? (B|KB|MB)/);
  await expect(dialog.getByRole("button", { name: "Copy the path of Data folder" })).toBeVisible();

  const download = page.waitForEvent("download");
  await dialog.getByTestId("data-export").click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/^kivo-chat-\d{4}-\d{2}-\d{2}\.zip$/);
  await expect(dialog.getByTestId("data-message")).toContainText("Saved kivo-chat-");

  // A second window on the same chat is told about the clear and the Undo.
  const other = await page.context().newPage();
  await other.goto("/");
  await expect(chatLog(other, "Kivo").getByText("Say hello", { exact: true })).toBeVisible();

  await dialog.getByTestId("data-clear").click();
  await expect(dialog.getByTestId("data-cleared")).toContainText("Kivo's chat is cleared.");
  await expect(dialog.getByTestId("data-undo")).toHaveText(/Undo, \d+ s left/);
  await closeSettings(page);
  await expect(chatLog(page, "Kivo").getByText("Say hello", { exact: true })).toHaveCount(0);
  await expect(chatLog(other, "Kivo").getByText("Say hello", { exact: true })).toHaveCount(0);

  await openPane(page, "data");
  await settingsDialog(page).getByTestId("data-undo").click();
  await expect(settingsDialog(page).getByTestId("data-message")).toContainText(
    "Kivo's chat is back.",
  );
  await closeSettings(page);
  await expect(chatLog(page, "Kivo").getByText("Say hello", { exact: true }).first()).toBeVisible();
  await expect(
    chatLog(other, "Kivo").getByText("Say hello", { exact: true }).first(),
  ).toBeVisible();
  await other.close();
});

test("new bots start from the defaults in Settings", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  const dialog = await openPane(page, "newBots");
  await dialog.getByRole("combobox", { name: "Program" }).click();
  await page.getByRole("option", { name: "Mock B" }).click();
  await expect(dialog.getByRole("combobox", { name: "Program" })).toHaveText("Mock B");
  await dialog.getByRole("combobox", { name: "Model" }).click();
  await page.getByRole("option").nth(2).click();
  await expect(dialog.getByRole("combobox", { name: "Model" })).not.toHaveText(
    "The program's default",
  );
  await dialog.getByTestId("new-bot-helpers").click();
  await expect(dialog.getByTestId("new-bot-helpers")).toHaveAttribute("aria-checked", "false");
  await closeSettings(page);

  await page
    .getByRole("button", { name: /^New bot/ })
    .first()
    .click();
  const create = page.getByRole("dialog", { name: "New bot" });
  await expect(create.getByRole("combobox", { name: "Runs on" })).toHaveText(/Mock B/);
});

import { mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Locator, Page } from "@playwright/test";
import {
  chatLog,
  composer,
  createBot,
  finishFirstRun,
  isNarrow,
  openSettings,
  send,
} from "./support/app";
import { expect, test } from "./support/fixtures";

// T46 (M2): polish and known issues. Each test names the packet item it covers.

const SHOTS = resolve(import.meta.dirname, "../../.artifacts/t46");

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  const width = page.viewportSize()?.width ?? 1440;
  const scheme = (await page.locator("html").getAttribute("data-scheme")) ?? "dark";
  await page.screenshot({
    path: join(SHOTS, `${name}-${width}-${scheme}.png`),
    animations: "disabled",
  });
}

function pickerRow(panel: Locator, connection: string, model: string): Locator {
  return panel.locator(
    `[data-testid="picker-model"][data-connection="${connection}"][data-model="${model}"]`,
  );
}

/** Opens the model picker and chooses Ask once for a model of Mock B. */
async function askOnce(page: Page, model: string): Promise<void> {
  await page.getByTestId("model-picker").click();
  const panel = page.getByTestId("model-picker-panel");
  await expect(panel).toBeVisible();
  await panel.locator('[data-rail-item][data-connection="mock-b"]').click();
  await pickerRow(panel, "mock-b", model).click();
  const dialog = page.getByRole("dialog").filter({ has: page.getByTestId("picker-ask") });
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("picker-ask-once").click();
  await expect(dialog).toBeHidden();
}

test.describe("item 3: Ask once on a provider billed per token", () => {
  test("asks before it costs money; Don't send keeps the words, Allow once runs the helper", async ({
    page,
    daemon,
  }) => {
    // Mock B bills per token for this test only.
    process.env.KIVOBOT_MOCK_BILLING = "mock-b=api_key";
    try {
      await daemon.restart();
      await finishFirstRun(page, daemon);
      await createBot(page, { name: "Penny", runsOn: "Mock A" });
      await askOnce(page, "mock-b-quick");
      await expect(page.getByTestId("once-chip")).toContainText("Mock B Quick");

      // The first try asks, and Don't send sends nothing and keeps the draft.
      await send(page, "Penny", "/mock hello Count the files");
      const ask = page.getByRole("dialog", { name: /^Start a helper on Mock B Quick/ });
      await expect(ask).toBeVisible();
      await expect(ask.getByTestId("cost-warning")).toHaveText(
        "Mock B Quick · Mock B is billed per token to your API key. This helper may cost money.",
      );
      await shot(page, "ask-once-cost");
      await ask.getByRole("button", { name: "Don't send" }).first().click();
      await expect(ask).toBeHidden();
      const log = chatLog(page, "Penny");
      await expect(log.getByTestId("helper-block")).toHaveCount(0);
      await expect(composer(page, "Penny")).toHaveValue("/mock hello Count the files");
      await expect(page.getByTestId("once-chip")).toBeVisible();

      // Esc is the same as Don't send.
      await composer(page, "Penny").press("Enter");
      await expect(ask).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(ask).toBeHidden();
      await expect(log.getByTestId("helper-block")).toHaveCount(0);

      // Allow once sends it to a helper on Mock B; the bot stays on Mock A.
      await composer(page, "Penny").press("Enter");
      await expect(ask).toBeVisible();
      await ask.getByTestId("cost-allow").click();
      await expect(ask).toBeHidden();
      const helper = log.getByRole("region", { name: /^Helper on Mock B · Mock B Quick/ });
      await expect(helper).toBeVisible();
      await expect(helper.getByTestId("helper-state")).toContainText("Done", { timeout: 20_000 });
      await expect(page.getByTestId("once-chip")).toHaveCount(0);
      await expect(log.getByText("This is Mock A")).toHaveCount(0);
      await expect(composer(page, "Penny")).toHaveValue("");
    } finally {
      delete process.env.KIVOBOT_MOCK_BILLING;
    }
  });

  test("a provider that does not bill per token never asks", async ({ page, daemon }) => {
    await finishFirstRun(page, daemon);
    await createBot(page, { name: "Local", runsOn: "Mock A" });
    await askOnce(page, "mock-b-quick");
    await send(page, "Local", "/mock hello Hi");
    const log = chatLog(page, "Local");
    await expect(
      log.getByRole("region", { name: /^Helper on Mock B · Mock B Quick/ }),
    ).toBeVisible();
    await expect(page.getByRole("dialog", { name: /^Start a helper on/ })).toHaveCount(0);
  });
});

test.describe("item 7: a dropped launch-key request", () => {
  test("@widths the first run still opens when the first key exchange fails", async ({
    page,
    daemon,
  }) => {
    // Under load, the dev proxy can drop the one request that trades the launch key. Before
    // T46 the page then stayed signed out and the test waited on "Get started" until it timed
    // out. Drop the first trade on purpose: the page tries again and signs in.
    let dropped = 0;
    await page.route("**/auth/exchange", async (route) => {
      if (dropped === 0) {
        dropped++;
        await route.abort("connectionreset");
        return;
      }
      await route.continue();
    });
    await finishFirstRun(page, daemon);
    expect(dropped).toBe(1);
    await expect(composer(page, "Kivo")).toBeVisible();
  });
});

test.describe("item 8: a group's zip export", () => {
  test("@widths the group menu and Settings → Data save the group chat as a zip", async ({
    page,
    daemon,
  }) => {
    await finishFirstRun(page, daemon);
    await createBot(page, { name: "Scout", runsOn: "Mock B" });
    if (isNarrow(page)) await page.getByRole("button", { name: "Back to your bots" }).click();
    await page.getByTestId("new-group").click();
    const dialog = page.getByRole("dialog", { name: "New group" });
    await dialog.getByRole("textbox", { name: "Name" }).fill("Launch team");
    for (const name of ["Kivo", "Scout"]) {
      const row = dialog.getByTestId("group-member-option").filter({ hasText: name });
      await row.click();
      await expect(row.getByRole("checkbox")).toBeChecked();
    }
    await dialog.getByRole("button", { name: "Create group" }).click();
    const box = page.getByRole("textbox", { name: "Chat in Launch team" });
    await box.fill("/mock hello what is the plan");
    await box.press("Enter");
    const log = page.getByRole("log", { name: "Chat in Launch team" });
    await expect(log.getByText(/You wrote: "what is the plan"/)).toBeVisible({ timeout: 20_000 });

    // From the group's menu.
    await page.getByTestId("group-menu").click();
    const fromMenu = page.waitForEvent("download");
    await page.getByTestId("group-export-zip").click();
    const first = await fromMenu;
    expect(first.suggestedFilename()).toMatch(/^launch-team-chat-\d{4}-\d{2}-\d{2}\.zip$/);
    const path = await first.path();
    expect(readFileSync(path).subarray(0, 2).toString()).toBe("PK");
    await shot(page, "group-export-menu");

    // From Settings → Data.
    if (isNarrow(page)) await page.getByRole("button", { name: "Back to your bots" }).click();
    await openSettings(page);
    const settings = page.getByRole("dialog", { name: /^Settings/ });
    await settings.getByTestId("settings-nav-data").filter({ visible: true }).first().click();
    const button = settings.getByTestId("data-export-group");
    await button.scrollIntoViewIfNeeded();
    const fromPane = page.waitForEvent("download");
    await button.click();
    expect((await fromPane).suggestedFilename()).toMatch(/^launch-team-chat-/);
    await expect(settings.getByTestId("data-group-message")).toContainText(
      "Saved launch-team-chat",
    );
    await shot(page, "group-export-data-pane");
  });
});

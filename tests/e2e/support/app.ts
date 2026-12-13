import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, type Locator, type Page, type TestInfo } from "@playwright/test";
import type { TestDaemon } from "./daemon";

// Helpers that drive KivoBot the way a person does: through the page only.

const SHOTS = resolve(import.meta.dirname, "../../../.artifacts/t14/shots");

/** Opens the launch address with the daemon's one-time key. */
export async function launch(page: Page, daemon: TestDaemon): Promise<void> {
  await page.goto(`/#k=${daemon.launchKey}`);
}

/** True below the medium width of master plan 8.11 (840 px), where one column shows. */
export function isNarrow(page: Page): boolean {
  return (page.viewportSize()?.width ?? 1440) < 840;
}

/** Walks the first run: welcome, engines, name, primary bot. Ends in Kivo's chat. */
export async function finishFirstRun(
  page: Page,
  daemon: TestDaemon,
  options: { name?: string; engine?: string } = {},
): Promise<void> {
  await launch(page, daemon);
  await page.getByRole("button", { name: "Get started" }).click();
  await expect(page.getByRole("heading", { name: "Agent programs on this Mac" })).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Your name").fill(options.name ?? "Sam");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("heading", { name: "Meet Kivo, your first bot" })).toBeVisible();
  if (options.engine) await page.getByRole("radio", { name: options.engine }).check();
  await page.getByRole("button", { name: "Start chatting with Kivo" }).click();
  await expect(composer(page, "Kivo")).toBeVisible();
}

/** The roster row of a bot. Its accessible name starts with the bot's name and a comma. */
export function rosterRow(page: Page, bot: string): Locator {
  return page
    .getByRole("navigation", { name: "Bots" })
    .getByRole("button", { name: new RegExp(`^${bot},`) });
}

/**
 * Opens Settings the way a person does: the Settings tab in the bottom bar on a narrow
 * screen, else Settings in Your menu, which your avatar at the foot of the roster opens.
 */
export async function openSettings(page: Page): Promise<void> {
  if (isNarrow(page)) {
    const tab = page.getByRole("navigation", { name: "Sections" }).getByRole("button", {
      name: "Settings",
    });
    if (await tab.isVisible()) {
      await tab.click();
      return;
    }
  }
  await page.getByTestId("your-menu").filter({ visible: true }).first().click();
  await page.getByRole("menuitem", { name: /^Settings/ }).click();
}

/** The chat log of a bot. */
export function chatLog(page: Page, bot: string): Locator {
  return page.getByRole("log", { name: `Chat with ${bot}` });
}

export function composer(page: Page, bot: string): Locator {
  return page.getByRole("textbox", { name: `Message ${bot}` });
}

/** Opens a bot's chat from the roster. On a narrow screen it goes back to the roster first. */
export async function openBot(page: Page, bot: string): Promise<void> {
  if (await composer(page, bot).isVisible()) return;
  const back = page.getByRole("button", { name: "Back to your bots" });
  if (isNarrow(page) && (await back.isVisible())) await back.click();
  await rosterRow(page, bot).click();
  await expect(composer(page, bot)).toBeVisible();
}

/** Types a message in the open chat and presses Enter. */
export async function send(page: Page, bot: string, text: string): Promise<void> {
  const box = composer(page, bot);
  await box.fill(text);
  await box.press("Enter");
}

/** Creates a bot through the New bot dialog, then waits for its chat. */
export async function createBot(
  page: Page,
  options: { name: string; runsOn?: string; shape?: string; colour?: string },
): Promise<void> {
  if (isNarrow(page)) {
    const back = page.getByRole("button", { name: "Back to your bots" });
    if (await back.isVisible()) await back.click();
  }
  await page.getByRole("button", { name: /^New bot/ }).click();
  const dialog = page.getByRole("dialog", { name: "New bot" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox", { name: "Name" }).fill(options.name);
  // The radios are visually hidden behind the avatar swatches, so pick them with the keyboard.
  for (const choice of [options.shape, options.colour]) {
    if (!choice) continue;
    const radio = dialog.getByRole("radio", { name: choice, exact: true });
    await radio.focus();
    await page.keyboard.press("Space");
    await expect(radio).toBeChecked();
  }
  if (options.runsOn) {
    await dialog.getByRole("combobox", { name: "Runs on" }).click();
    await page.getByRole("option", { name: options.runsOn }).click();
  }
  await dialog.getByRole("button", { name: "Create bot" }).click();
  await expect(dialog).toBeHidden();
  await expect(composer(page, options.name)).toBeVisible();
}

/**
 * A card that takes the place of another in the pinned slot ignores pointer clicks for
 * 400 ms, so a double-click cannot answer it (CARD_GUARD_MS in the chat feature). Wait that
 * long before clicking a card that follows another.
 */
export async function waitOutCardGuard(page: Page): Promise<void> {
  await page.waitForTimeout(450);
}

/** Saves a screenshot of a journey's end state in .artifacts/t14/shots/. */
export async function endShot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  const path = join(SHOTS, `${name}-${testInfo.project.name}.png`);
  await page.screenshot({ path, animations: "disabled" });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

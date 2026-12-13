import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Locator, Page, TestInfo } from "@playwright/test";
import { finishFirstRun, isNarrow, openSettings } from "./support/app";
import { expect, test } from "./support/fixtures";

// T44, Calendar and Reminders through KivoBot Calendar helper. The tests use the Apps
// fixtures (`?fixtures=1&appsFixtures=force`): Calendar is on the helper's path, and
// connecting Reminders is refused by macOS. No test builds or starts the real helper, and the
// System Settings request is answered by the test, so nothing opens on this Mac.
//
// Screenshots go to .artifacts/t44/.

const SHOTS = resolve(import.meta.dirname, "../../.artifacts/t44");

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(300);
  const path = join(SHOTS, `${name}-${testInfo.project.name}.png`);
  await page.screenshot({ path, animations: "disabled" });
  await testInfo.attach(name, { path, contentType: "image/png" });
}

/** Settings, Appearance, Light. The app starts dark. */
async function useLight(page: Page): Promise<void> {
  await page.keyboard.press("Escape");
  await openSettings(page);
  const settings = page.getByRole("dialog", { name: /^Settings/ });
  await settings.getByRole("button", { name: "Appearance" }).first().click();
  await settings
    .getByRole("region", { name: "Appearance" })
    .getByRole("radio", { name: "Light" })
    .click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", "light");
  await page.keyboard.press("Escape");
  await expect(settings).toHaveCount(0);
}

/** Scrolls the detail so the element sits in the middle, then takes the shot. */
async function shotOf(page: Page, testInfo: TestInfo, target: Locator, name: string) {
  await target.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await shot(page, testInfo, name);
}

async function openApp(page: Page, id: string, search: string): Promise<Locator> {
  const back = page.getByRole("button", { name: "Back to your bots" });
  if (isNarrow(page) && (await back.isVisible())) await back.click();
  await page.getByTestId("open-apps").filter({ visible: true }).first().click();
  const dialog = page.getByRole("dialog", { name: "Apps" });
  await expect(dialog.getByTestId("apps-list")).toBeVisible();
  await dialog.getByRole("searchbox", { name: "Search apps" }).fill(search);
  await dialog.getByTestId(`app-open-${id}`).click();
  const detail = dialog.getByTestId(`app-detail-${id}`);
  await expect(detail).toBeVisible();
  return detail;
}

test("Calendar's details say it goes through the helper @widths", async ({
  page,
  daemon,
}, testInfo) => {
  await finishFirstRun(page, daemon);
  await page.goto("/?fixtures=1&appsFixtures=force");
  const detail = await openApp(page, "calendar", "calendar");
  const path = detail.getByTestId("app-mac-path");
  await expect(path).toHaveAttribute("data-path", "eventkit");
  await expect(path).toContainText("How KivoBot reaches Calendar");
  await expect(path).toContainText("Through KivoBot Calendar helper");
  // macOS asks about the helper itself, not the program that started KivoBot.
  const notice = detail.getByTestId("app-mac-notice");
  await expect(notice).toContainText("whether KivoBot Calendar helper may use your calendars");
  await expect(notice).not.toContainText("Terminal");
  await shot(page, testInfo, "calendar-prompt-dark");
  await shotOf(page, testInfo, path, "calendar-helper-path-dark");

  await useLight(page);
  const light = await openApp(page, "calendar", "calendar");
  await shot(page, testInfo, "calendar-prompt-light");
  await shotOf(page, testInfo, light.getByTestId("app-mac-path"), "calendar-helper-path-light");
});

test("a refused Reminders says what to turn on, with a button to System Settings", async ({
  page,
  daemon,
}, testInfo) => {
  await finishFirstRun(page, daemon);
  await page.goto("/?fixtures=1&appsFixtures=force");
  const opened: string[] = [];
  await page.route("**/apps/*/privacy-settings", async (route) => {
    opened.push(new URL(route.request().url()).pathname);
    await route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' });
  });

  const detail = await openApp(page, "reminders", "reminders");
  await detail.getByTestId("app-button-reminders").click();
  const denied = detail.getByTestId("app-mac-denied");
  await expect(denied).toBeVisible();
  await expect(denied.getByRole("heading")).toHaveText(
    "macOS has not let KivoBot use your reminders",
  );
  await expect(denied).toContainText("then Reminders, and turn on KivoBot Calendar helper");
  await expect(denied).toContainText("Then press Connect again.");
  // The box says it all: no "Could not connect" line repeats it.
  await expect(detail.getByTestId("app-failure")).toHaveCount(0);
  await expect(detail.getByTestId("app-broken")).toHaveCount(0);
  await shot(page, testInfo, "reminders-denied-dark");

  // Keyboard: the button is reachable and works.
  const button = denied.getByRole("button", { name: "Open System Settings" });
  await button.focus();
  await expect(button).toBeFocused();
  await page.keyboard.press("Enter");
  await expect.poll(() => opened).toEqual(["/apps/reminders/privacy-settings"]);
  await expect(denied.getByRole("alert")).toHaveCount(0);

  await useLight(page);
  const light = await openApp(page, "reminders", "reminders");
  await expect(light.getByTestId("app-mac-denied")).toBeVisible();
  await shot(page, testInfo, "reminders-denied-light");
});

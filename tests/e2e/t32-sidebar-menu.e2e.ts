import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Locator, Page } from "@playwright/test";
import {
  chatLog,
  composer,
  createBot,
  finishFirstRun,
  isNarrow,
  openBot,
  rosterRow,
  send,
} from "./support/app";
import { expect, test } from "./support/fixtures";

// T32 (M2): the roster folds to a slim rail, round Search and New bot buttons, rows that show
// the last message and a status only while a bot works or waits, and Your menu with the usage
// summary. The mock engine's `limits` scenario reports limits the way Codex (windows) and
// Claude Code (a state) do.

function axeSource(): string | null {
  try {
    return createRequire(import.meta.url).resolve("axe-core/axe.min.js");
  } catch {
    const cached = join(homedir(), ".bun/install/cache/axe-core@4.12.1@@@1/axe.min.js");
    return existsSync(cached) ? cached : null;
  }
}

/** The roster as a person sees it: on a phone, Back first. */
async function toRoster(page: Page): Promise<void> {
  if (!isNarrow(page)) return;
  const back = page.getByRole("button", { name: "Back to your bots" });
  if (await back.isVisible()) await back.click();
}

async function openYourMenu(page: Page): Promise<Locator> {
  await toRoster(page);
  await page.getByTestId("your-menu").filter({ visible: true }).first().click();
  const menu = page.getByRole("menu", { name: "Your menu" });
  await expect(menu).toBeVisible();
  return menu;
}

async function waitForReply(page: Page, bot: string, text: string): Promise<void> {
  await expect(chatLog(page, bot).getByText(text).first()).toBeVisible({ timeout: 20_000 });
}

test("@widths rows show the last message; Your menu has usage, Settings, Theme, and Pause all", async ({
  page,
  daemon,
}) => {
  await finishFirstRun(page, daemon, { name: "Sam Rivera" });
  // Kivo runs on Mock A, which reports two windows. Scout runs on Mock B, which gives a state.
  await send(page, "Kivo", "/mock limits 62 31");
  await waitForReply(page, "Kivo", "Mock A reported its usage limits.");
  await createBot(page, { name: "Scout", runsOn: "Mock B" });
  await send(page, "Scout", "/mock limits state close");
  await waitForReply(page, "Scout", "Mock B reported its usage limits.");

  // The roster has no search box any more: a round Search button opens the palette.
  await toRoster(page);
  const sidebar = page.getByTestId("sidebar");
  await expect(sidebar.getByRole("searchbox")).toHaveCount(0);
  await sidebar.getByRole("button", { name: /^Search bots and commands/ }).click();
  await expect(page.getByRole("dialog", { name: "Commands" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Commands" })).toBeHidden();
  await expect(sidebar.getByRole("button", { name: /^New bot/ })).toBeVisible();

  // Each row shows the bot's last message, like a chat app.
  await expect(rosterRow(page, "Scout").getByTestId("row-preview")).toHaveText(
    "Mock B reported its usage limits.",
  );
  await expect(rosterRow(page, "Scout").getByTestId("row-status")).toHaveCount(0);

  // One way to Settings from the roster: the sliders button is gone.
  await expect(page.getByTestId("open-settings")).toHaveCount(0);

  // Your menu: the usage summary first.
  let menu = await openYourMenu(page);
  const mockA = menu.locator('[data-testid="usage-provider"][data-connection-id="mock-a"]');
  const mockB = menu.locator('[data-testid="usage-provider"][data-connection-id="mock-b"]');
  await expect(mockA.getByRole("img", { name: /^5-hour limit, 62% used/ })).toBeVisible();
  await expect(mockA.getByRole("img", { name: /^Weekly limit, 31% used/ })).toBeVisible();
  await expect(mockA).toContainText("1 run");
  await expect(mockB).toContainText("Close to limit");
  await expect(mockB).toContainText(/Resets /);
  await expect(menu.getByTestId("usage-today")).toContainText("Today · 2 runs");
  // No sign-out and no upgrade: KivoBot has no accounts.
  await expect(menu.getByRole("menuitem", { name: /sign out|log out|upgrade/i })).toHaveCount(0);

  if (!isNarrow(page)) {
    const source = axeSource();
    if (source) {
      await page.evaluate(() =>
        Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))),
      );
      await page.addScriptTag({ path: source });
      const serious = await page.evaluate(async () => {
        // biome-ignore lint/suspicious/noExplicitAny: axe is injected at run time.
        const axe = (window as any).axe;
        const result = await axe.run('[data-testid="your-menu-content"]', {
          runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
        });
        return result.violations
          .filter((v: { impact: string }) => v.impact === "serious" || v.impact === "critical")
          .map((v: { id: string }) => v.id);
      });
      expect(serious).toEqual([]);
    }
  }

  // Settings opens at General.
  await menu.getByRole("menuitem", { name: /^Settings/ }).click();
  const settings = page.getByRole("dialog", { name: /^Settings/ });
  await expect(settings).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();

  // Theme: a quick light, dark, or system, and the two current looks.
  menu = await openYourMenu(page);
  await menu.getByRole("menuitem", { name: "Theme" }).click();
  const light = page.getByRole("menuitemradio", { name: "Light" });
  await expect(page.getByRole("menuitem", { name: "Light look: Kivo" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Dark look: Kivo" })).toBeVisible();
  await light.click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", "light");
  menu = await openYourMenu(page);
  await menu.getByRole("menuitem", { name: "Theme" }).click();
  await expect(page.getByRole("menuitemradio", { name: "Light" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  await page.getByRole("menuitemradio", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", "dark");

  // Help reaches Diagnostics.
  menu = await openYourMenu(page);
  await menu.getByRole("menuitem", { name: "Help" }).click();
  await page.getByRole("menuitem", { name: "Diagnostics" }).click();
  await expect(settings).toBeVisible();
  await page.keyboard.press("Escape");

  // Pause all, then Resume all.
  menu = await openYourMenu(page);
  await menu.getByRole("menuitem", { name: "Pause all bots" }).click();
  await expect(page.getByTestId("your-menu").filter({ visible: true }).first()).toContainText(
    "All bots are paused",
  );
  menu = await openYourMenu(page);
  await menu.getByRole("menuitem", { name: "Resume all bots" }).click();
  await expect(page.getByTestId("your-menu").filter({ visible: true }).first()).toContainText(
    "On this Mac",
  );
});

test("@widths the roster folds to a rail with ⌘\\ and the button, and remembers it", async ({
  page,
  daemon,
}) => {
  test.skip(isNarrow(page), "On a phone the roster is the home screen and does not fold.");
  await finishFirstRun(page, daemon);
  await createBot(page, { name: "Scout", runsOn: "Mock B" });
  await send(page, "Scout", "/mock hello");
  await waitForReply(page, "Scout", "the mock engine");

  const aside = page.getByTestId("roster-aside");
  await expect(aside).toHaveAttribute("data-collapsed", "false");
  const wide = (await aside.boundingBox())?.width ?? 0;
  expect(wide).toBeGreaterThan(250);

  // The shortcut folds it.
  await composer(page, "Scout").focus();
  await page.keyboard.press("ControlOrMeta+Backslash");
  await expect(aside).toHaveAttribute("data-collapsed", "true");
  await expect(async () => {
    expect((await aside.boundingBox())?.width ?? 0).toBeLessThan(70);
  }).toPass();
  // Focus stays where the user was.
  await expect(composer(page, "Scout")).toBeFocused();

  // Kivo on top, then the other bots, then New bot, Apps, and your avatar at the bottom.
  const rail = page.getByTestId("sidebar-rail");
  const bots = rail.getByTestId("rail-bot");
  await expect(bots).toHaveCount(2);
  await expect(bots.first()).toHaveAccessibleName(/^Kivo, /);
  await expect(bots.nth(1)).toHaveAccessibleName(/^Scout, /);
  await expect(rail.getByRole("button", { name: /^New bot/ })).toBeVisible();
  await expect(rail.getByTestId("open-apps")).toBeVisible();
  await expect(rail.getByTestId("your-menu")).toBeVisible();
  // A tooltip names each bot and shows its last message.
  await bots.nth(1).hover();
  await expect(page.getByRole("tooltip")).toContainText("Scout");
  // Picking a bot in the rail opens it.
  await bots.first().click();
  await expect(composer(page, "Kivo")).toBeVisible();
  await expect(bots.first()).toHaveAttribute("aria-current", "page");

  // Your menu opens from the rail too.
  await rail.getByTestId("your-menu").click();
  await expect(page.getByRole("menu", { name: "Your menu" })).toBeVisible();
  await page.keyboard.press("Escape");

  // Remembered on this device.
  await page.reload();
  await expect(page.getByTestId("roster-aside")).toHaveAttribute("data-collapsed", "true");

  // The button unfolds it and keeps focus on the toggle.
  await page.getByTestId("sidebar-toggle").click();
  await expect(aside).toHaveAttribute("data-collapsed", "false");
  await expect(page.getByTestId("sidebar-toggle")).toBeFocused();
  await expect(page.getByTestId("sidebar-toggle")).toHaveAccessibleName(/^Collapse sidebar/);

  // From a bot's row, the shortcut keeps focus on that bot: its avatar in the rail.
  await rosterRow(page, "Scout").focus();
  await page.keyboard.press("ControlOrMeta+Backslash");
  await expect(aside).toHaveAttribute("data-collapsed", "true");
  await expect(rail.locator('[data-testid="rail-bot"]').nth(1)).toBeFocused();
  // mod+shift+S does the same, for when mod+\ is taken; and back to the row.
  await page.keyboard.press("ControlOrMeta+Shift+S");
  await expect(aside).toHaveAttribute("data-collapsed", "false");
  await expect(rosterRow(page, "Scout")).toBeFocused();

  // An open bot that is hidden still shows in the rail, marked Hidden.
  await rosterRow(page, "Scout").click();
  await rosterRow(page, "Scout").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Hide bot" }).click();
  await page.keyboard.press("ControlOrMeta+Backslash");
  const hidden = rail.getByRole("list", { name: "Hidden bots" });
  await expect(hidden.getByTestId("rail-bot")).toHaveAccessibleName(/^Scout, /);
  await expect(hidden.getByTestId("rail-bot")).toHaveAttribute("aria-current", "page");
  await page.keyboard.press("ControlOrMeta+Backslash");

  // The palette has it too.
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("Collapse sidebar");
  await page.getByRole("option", { name: /Collapse sidebar/ }).click();
  await expect(aside).toHaveAttribute("data-collapsed", "true");

  // With reduced motion the edge does not slide.
  await page.emulateMedia({ reducedMotion: "reduce" });
  const transition = await aside.evaluate((el) => getComputedStyle(el).transitionProperty);
  expect(transition).toBe("none");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  expect(await aside.evaluate((el) => getComputedStyle(el).transitionProperty)).toBe("width");
});

test("a row shows a status only while the bot works or needs you", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  await createBot(page, { name: "Builder", runsOn: "Mock A" });
  await send(page, "Builder", "/mock approval");
  const row = rosterRow(page, "Builder");
  await expect(row.getByTestId("row-status")).toHaveText("Needs you");
  await expect(row.getByTestId("row-status")).toHaveAttribute("data-tone", "needsYou");
  await page.getByRole("button", { name: "Deny" }).first().click();
  await waitForReply(page, "Builder", "I left the build folder alone.");
  await openBot(page, "Builder");
  await expect(row.getByTestId("row-status")).toHaveCount(0);
  await expect(row.getByTestId("row-preview")).toHaveText("Okay. I left the build folder alone.");
});

import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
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
  send,
} from "./support/app";
import { expect, test } from "./support/fixtures";

// T38 (M2): search across every chat from the palette (mod+K then type, or mod+shift+F),
// with filter chips, results grouped by bot, and Enter opening the chat at that item; the
// History list in a bot's details; and an old chat indexed in the background after an
// upgrade, found and opened 1,200 messages back.

const SHOTS = resolve(import.meta.dirname, "../../.artifacts/t38");
const SEED = resolve(import.meta.dirname, "support/seed-history.ts");

function searchDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: "Search chats" });
}

async function waitIdle(page: Page, bot: string): Promise<void> {
  await expect(composer(page, bot)).toHaveAttribute("placeholder", new RegExp(`^Message ${bot}`), {
    timeout: 30_000,
  });
}

async function useScheme(page: Page, scheme: "dark" | "light"): Promise<void> {
  if (isNarrow(page)) {
    const back = page.getByRole("button", { name: "Back to your bots" });
    if (await back.isVisible()) await back.click();
  }
  await openSettings(page);
  const dialog = page.getByRole("dialog", { name: /^Settings/ });
  await dialog.getByTestId("settings-nav-appearance").click();
  await dialog.getByRole("radio", { name: scheme === "light" ? "Light" : "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", scheme);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

/** The daemon's log lines on disk. Info lines are not printed, only written. */
function logLines(dataDir: string): string {
  const dir = join(dataDir, "logs");
  if (!existsSync(dir)) return "";
  return readdirSync(dir)
    .map((name) => readFileSync(join(dir, name), "utf8"))
    .join("");
}

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  const width = page.viewportSize()?.width ?? 1440;
  const scheme = await page.locator("html").getAttribute("data-scheme");
  await page.waitForTimeout(250);
  await page.screenshot({
    path: `${SHOTS}/${name}-${scheme}-${width}.png`,
    animations: "disabled",
  });
}

test("@widths search every chat, filter, and open the chat at a hit", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  await send(page, "Kivo", "Plan the quarterly review");
  await waitIdle(page, "Kivo");
  await createBot(page, { name: "Scout", runsOn: "Mock B" });
  await send(page, "Scout", "Draft the quarterly newsletter");
  await waitIdle(page, "Scout");

  // mod+shift+F opens the search straight away.
  await page.keyboard.press("ControlOrMeta+Shift+f");
  const dialog = searchDialog(page);
  await expect(dialog).toBeVisible();
  const box = dialog.getByTestId("search-input");
  await expect(box).toBeFocused();
  await expect(dialog).toContainText("Quotes find a phrase.");
  await box.pressSequentially("quarterly");
  const hits = dialog.getByTestId("search-hit");
  await expect(hits.first()).toBeVisible();
  // Grouped by bot, Scout's newer message first.
  const groups = dialog.getByTestId("search-group");
  await expect(groups.first()).toContainText("Scout");
  await expect(groups.nth(1)).toContainText("Kivo");
  await expect(dialog.locator("mark").first()).toHaveText(/quarterly/i);

  for (const scheme of ["dark", "light"] as const) {
    if (scheme === "light") {
      await page.keyboard.press("Escape");
      await useScheme(page, "light");
      await page.keyboard.press("ControlOrMeta+Shift+f");
      await dialog.getByTestId("search-input").fill("quarterly");
      await expect(hits.first()).toBeVisible();
    }
    await shot(page, "search");
  }

  // A filter chip: only Kivo's messages. Kivo is in the list of bots.
  await dialog.getByRole("combobox", { name: "Bot" }).click();
  await page.getByRole("option", { name: "Kivo" }).click();
  await expect(groups).toHaveCount(1);
  await expect(groups.first()).toContainText("Kivo");
  // With a phrase only Scout has, nothing is found, and the filters can be cleared.
  await box.fill('"quarterly newsletter"');
  await expect(dialog.getByTestId("search-empty")).toContainText("with these filters");
  await dialog.getByRole("button", { name: "Clear filters" }).click();
  await expect(groups.first()).toContainText("Scout");
  // -word leaves Scout's message out.
  await box.fill("quarterly -newsletter");
  await dialog.getByRole("combobox", { name: "Kind" }).click();
  await page.getByRole("option", { name: "Your messages" }).click();
  await expect(hits).toHaveCount(1);
  await expect(hits.first()).toContainText("Plan the quarterly review");

  // Enter opens Kivo's chat at that message, in view and focused.
  await box.focus();
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(composer(page, "Kivo")).toBeVisible();
  const shown = chatLog(page, "Kivo").locator("[data-revealed=true]");
  await expect(shown).toBeFocused();
  await expect(shown).toContainText("Plan the quarterly review");

  // mod+K, then type: "Search chats for …" carries the words over. Backspace in an empty
  // box goes back to the commands.
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByTestId("command-palette");
  await expect(palette).toBeVisible();
  await page.keyboard.type("newsletter");
  await expect(palette.getByTestId("palette-search-chats")).toContainText(
    "Search chats for “newsletter”",
  );
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("search-input")).toHaveValue("newsletter");
  await expect(hits.first()).toContainText("newsletter");
  await dialog.getByTestId("search-input").fill("");
  await page.keyboard.press("Backspace");
  await expect(page.getByTestId("command-palette")).toBeVisible();
  await page.keyboard.press("Escape");

  // Nothing scrolls the page sideways.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
});

test("@widths the History list opens the chat at a day", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  await send(page, "Kivo", "Say hello");
  await waitIdle(page, "Kivo");
  await page.getByRole("button", { name: /Open details/ }).click();
  const history = page.getByTestId("details-slot-history");
  await history.scrollIntoViewIfNeeded();
  const day = history.getByTestId("history-day");
  await expect(day).toHaveCount(1);
  await expect(day).toContainText("Today");
  await expect(day).toContainText(/\d+ messages/);

  for (const scheme of ["dark", "light"] as const) {
    if (scheme === "light") {
      await page.keyboard.press("Escape");
      await useScheme(page, "light");
      await openBot(page, "Kivo");
      await page.getByRole("button", { name: /Open details/ }).click();
      await history.scrollIntoViewIfNeeded();
      await expect(day).toBeVisible();
    }
    await shot(page, "history");
  }

  await day.click();
  if (isNarrow(page)) await expect(history).toBeHidden();
  const shown = chatLog(page, "Kivo").locator("[data-revealed=true]");
  await expect(shown).toBeFocused();
  // The day's first message is Kivo's welcome, from the first run.
  await expect(shown).toContainText("Hi Sam, I'm Kivo.");
});

test("an old chat is indexed after an upgrade, and a hit 1,200 messages back opens", async ({
  page,
  daemon,
}) => {
  test.setTimeout(150_000);
  await finishFirstRun(page, daemon);
  await daemon.stop();
  const seeded = spawnSync("bun", [SEED, daemon.dataDir, "Kivo", "1200"], { encoding: "utf8" });
  expect(seeded.status, seeded.stderr).toBe(0);
  await daemon.start();
  // The tab keeps its session across the restart and reconnects by itself.
  await expect(page.getByText("Reconnecting to KivoBot")).toHaveCount(0, { timeout: 30_000 });
  await page.reload();
  await expect(composer(page, "Kivo")).toBeVisible();
  // The daemon built the index for the old rows in the background.
  await expect.poll(() => logLines(daemon.dataDir)).toContain('"search.index_built"');

  await page.keyboard.press("ControlOrMeta+Shift+f");
  const dialog = searchDialog(page);
  await dialog.getByTestId("search-input").fill("lighthouse");
  const hits = dialog.getByTestId("search-hit");
  await expect(hits).toHaveCount(1);
  await expect(dialog.getByTestId("search-indexing")).toHaveCount(0);
  await page.keyboard.press("Enter");
  const shown = chatLog(page, "Kivo").locator("[data-revealed=true]");
  await expect(shown).toBeFocused({ timeout: 30_000 });
  await expect(shown).toContainText("Ask the lighthouse keeper about the fog");

  // Many results come 50 at a time.
  await page.keyboard.press("ControlOrMeta+Shift+f");
  await dialog.getByTestId("search-input").fill("old message");
  await expect(hits).toHaveCount(50);
  await dialog.getByTestId("search-more").click();
  await expect(hits).toHaveCount(100);

  // A pasted paragraph: only the first 12 words count, and the search says so.
  await dialog.getByTestId("search-input").fill(`old ${"message ".repeat(14)}`);
  await expect(dialog.getByTestId("search-ignored")).toContainText("3 more were left out");
  await expect(hits).toHaveCount(50);
});

import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { chatLog, composer, finishFirstRun, isNarrow, openBot, send } from "./support/app";
import { expect, test } from "./support/fixtures";

// T46 item 12: a keyboard-only pass and a 200 % zoom pass over the screens added in M2:
// the Settings panes (Usage, Notifications, Shortcuts, Data, New bots, Browser, Skills,
// Workflows), Search chats, the undo preview, groups, and the Screen tab.
//
// Keyboard: each screen is reached and worked with keys only, and a walk with Tab records
// every stop. Each stop must show a focus ring and sit on screen. 200 %: a 1440 by 900 window
// at 200 % zoom is 720 by 450 CSS pixels, so the same screens run at that size, with no page
// that scrolls sideways. Reports go to .artifacts/t46/keyboard/; screenshots to .artifacts/t46.

const OUT = resolve(import.meta.dirname, "../../.artifacts/t46");

interface Stop {
  tag: string;
  role: string | null;
  name: string;
  testId: string | null;
  ring: boolean;
  onScreen: boolean;
}

/** What has focus now, and whether a person can see that it has. */
async function stop(page: Page): Promise<Stop | null> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body) return null;
    const style = getComputedStyle(el);
    const outline = style.outlineStyle !== "none" && Number.parseFloat(style.outlineWidth) >= 1;
    const shadow = style.boxShadow !== "none" && style.boxShadow !== "";
    const rect = el.getBoundingClientRect();
    const onScreen =
      rect.width > 0 &&
      rect.height > 0 &&
      rect.bottom > 0 &&
      rect.right > 0 &&
      rect.top < window.innerHeight &&
      rect.left < window.innerWidth;
    const name = (el.getAttribute("aria-label") ?? el.getAttribute("title") ?? el.textContent ?? "")
      .trim()
      .slice(0, 60);
    return {
      tag: el.tagName.toLowerCase(),
      role: el.getAttribute("role"),
      name,
      testId: el.getAttribute("data-testid"),
      ring: outline || shadow,
      onScreen,
    };
  });
}

/** Presses Tab up to `max` times (or until focus comes back round) and checks each stop. */
async function tabWalk(page: Page, name: string, max = 40): Promise<Stop[]> {
  const stops: Stop[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < max; i++) {
    await page.keyboard.press("Tab");
    const s = await stop(page);
    if (!s) continue;
    const key = `${s.tag}|${s.role}|${s.name}|${s.testId}`;
    if (seen.has(key) && stops.length > 3) break;
    seen.add(key);
    stops.push(s);
  }
  const dir = join(OUT, "keyboard");
  mkdirSync(dir, { recursive: true });
  const width = page.viewportSize()?.width ?? 1440;
  writeFileSync(join(dir, `${name}-${width}.json`), JSON.stringify(stops, null, 2));
  const bad = stops.filter((s) => !s.ring || !s.onScreen);
  expect.soft(bad, `${name}: stops without a visible ring or off screen`).toEqual([]);
  expect.soft(stops.length, `${name}: Tab reaches something`).toBeGreaterThan(0);
  return stops;
}

/** No page that scrolls sideways at this size. */
async function noSideways(page: Page, name: string): Promise<void> {
  const over = await page.evaluate(() => {
    const doc = document.documentElement;
    const out: string[] = [];
    if (doc.scrollWidth > doc.clientWidth + 1) out.push(`page ${doc.scrollWidth}`);
    for (const el of document.querySelectorAll<HTMLElement>("[role=dialog], main, aside")) {
      const style = getComputedStyle(el);
      if (style.overflowX === "visible" && el.scrollWidth > el.clientWidth + 1) {
        out.push(`${el.tagName.toLowerCase()} ${el.scrollWidth}>${el.clientWidth}`);
      }
    }
    return out;
  });
  expect.soft(over, `${name}: nothing scrolls sideways`).toEqual([]);
}

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const width = page.viewportSize()?.width ?? 1440;
  await page.screenshot({ path: join(OUT, `${name}-${width}.png`), animations: "disabled" });
}

function settingsDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: /^Settings/ });
}

/** Opens Settings with its shortcut and goes to a pane with the keyboard. */
async function paneByKeys(page: Page, label: string): Promise<Locator> {
  const dialog = settingsDialog(page);
  if (!(await dialog.isVisible())) {
    await page.keyboard.press("ControlOrMeta+Comma");
    await expect(dialog).toBeVisible();
  }
  // The search box takes the words; Enter opens the first pane that matches.
  const search = dialog.getByRole("searchbox").or(dialog.getByRole("textbox")).first();
  await search.focus();
  const nav = dialog.getByRole("button", { name: label, exact: true }).filter({ visible: true });
  // Move focus to the pane's button in the rail (or the chips on a narrow sheet) with Tab.
  for (let i = 0; i < 30; i++) {
    if (await nav.first().evaluate((el) => el === document.activeElement)) break;
    await page.keyboard.press("Tab");
  }
  await expect(nav.first()).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(
    dialog.getByTestId("settings-where").or(dialog.getByRole("heading")).first(),
  ).toBeVisible();
  return dialog;
}

const PANES = [
  "Usage",
  "Notifications",
  "Keyboard shortcuts",
  "Data",
  "New bots",
  "Browser",
  "Skills",
  "Workflows",
];

for (const size of [
  { label: "keyboard", width: 1440, height: 900 },
  { label: "zoom 200 %", width: 720, height: 450 },
]) {
  test.describe(`${size.label}`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test("Settings panes added in M2", async ({ page, daemon }) => {
      await finishFirstRun(page, daemon);
      await openBot(page, "Kivo");
      await send(page, "Kivo", "/mock hello Say hello");
      await expect(page.getByTestId("composer-send")).toBeVisible({ timeout: 20_000 });
      for (const pane of PANES) {
        const dialog = await paneByKeys(page, pane);
        const slug = pane.toLowerCase().replace(/\s+/g, "-");
        await shot(page, `kbd-pane-${slug}`);
        await tabWalk(page, `pane-${slug}`);
        await noSideways(page, `pane-${slug}`);
        await expect(dialog).toBeVisible();
      }
      // The workflow editor opens and closes from the keyboard, and focus comes back.
      const dialog = await paneByKeys(page, "Workflows");
      const add = dialog.getByTestId("workflow-new");
      await add.focus();
      await page.keyboard.press("Enter");
      const editor = page.getByRole("dialog", { name: "New workflow" });
      await expect(editor).toBeVisible();
      await tabWalk(page, "workflow-editor");
      await noSideways(page, "workflow-editor");
      await shot(page, "kbd-workflow-editor");
      await page.keyboard.press("Escape");
      await expect(editor).toBeHidden();
      await expect(add).toBeFocused();
      await page.keyboard.press("Escape");
      await expect(settingsDialog(page)).toBeHidden();
    });

    test("Search chats, from keys to the message", async ({ page, daemon }) => {
      await finishFirstRun(page, daemon);
      await openBot(page, "Kivo");
      await send(page, "Kivo", "/mock hello Plan the quarterly review");
      await expect(page.getByTestId("composer-send")).toBeVisible({ timeout: 20_000 });
      await page.keyboard.press("ControlOrMeta+Shift+f");
      const search = page.getByRole("dialog", { name: "Search chats" });
      await expect(search).toBeVisible();
      await expect(search.getByTestId("search-input")).toBeFocused();
      await page.keyboard.type("quarterly");
      await expect(search.getByTestId("search-hit").first()).toBeVisible();
      await noSideways(page, "search");
      await shot(page, "kbd-search");
      await tabWalk(page, "search", 20);
      await search.getByTestId("search-input").focus();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Enter");
      await expect(search).toBeHidden();
      await expect(
        chatLog(page, "Kivo").getByText("Plan the quarterly review").first(),
      ).toBeVisible();
    });

    test("the undo preview", async ({ page, daemon }) => {
      await finishFirstRun(page, daemon);
      await openBot(page, "Kivo");
      const { mkdirSync: mk, writeFileSync: wr } = await import("node:fs");
      const workspace = join(daemon.workspaceDir, "kivo");
      mk(workspace, { recursive: true });
      wr(join(workspace, "README.md"), "# Demo\n");
      wr(join(workspace, "old.txt"), "old\n");
      await send(page, "Kivo", "/mock files");
      const changed = chatLog(page, "Kivo")
        .locator('[data-note="files_changed"]')
        .filter({ hasText: "Changed 3 files" });
      await expect(changed).toBeVisible({ timeout: 20_000 });
      // Reached with Shift+Tab from the message box.
      const undo = changed.getByTestId("files-undo");
      await expect(undo).toBeEnabled();
      await expect(page.getByTestId("composer-send")).toBeVisible({ timeout: 20_000 });
      await composer(page, "Kivo").focus();
      for (let i = 0; i < 25; i++) {
        if (await undo.evaluate((el) => el === document.activeElement)) break;
        await page.keyboard.press("Shift+Tab");
      }
      await expect(undo).toBeFocused();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: "Undo this run's file changes" });
      await expect(dialog.getByTestId("files-preview-row")).toHaveCount(3);
      await noSideways(page, "undo-preview");
      await shot(page, "kbd-undo-preview");
      await tabWalk(page, "undo-preview", 15);
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(undo).toBeFocused();
    });

    test("a group, made and used with the keyboard", async ({ page, daemon }) => {
      await finishFirstRun(page, daemon);
      // A second bot, from the palette.
      await page.keyboard.press("ControlOrMeta+n");
      const create = page.getByRole("dialog", { name: "New bot" });
      await expect(create).toBeVisible();
      await page.keyboard.type("Scout");
      await create.getByRole("button", { name: "Create bot" }).focus();
      await page.keyboard.press("Enter");
      await expect(create).toBeHidden();
      // New group from the command palette.
      await page.keyboard.press("ControlOrMeta+k");
      await page.keyboard.type("New group");
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: "New group" });
      await expect(dialog).toBeVisible();
      await page.keyboard.type("Launch team");
      for (const name of ["Kivo", "Scout"]) {
        const box = dialog
          .getByTestId("group-member-option")
          .filter({ hasText: name })
          .getByRole("checkbox");
        for (let i = 0; i < 15; i++) {
          if (await box.evaluate((el) => el === document.activeElement)) break;
          await page.keyboard.press("Tab");
        }
        await expect(box).toBeFocused();
        await page.keyboard.press("Space");
        await expect(box).toBeChecked();
      }
      await noSideways(page, "group-new");
      await shot(page, "kbd-group-new");
      await tabWalk(page, "group-new", 20);
      const go = dialog.getByRole("button", { name: "Create group" });
      await go.focus();
      await page.keyboard.press("Enter");
      await expect(dialog).toBeHidden();
      // The new group's message box has focus, so the next keys go there.
      const box = page.getByRole("textbox", { name: "Chat in Launch team" });
      await expect(box).toBeFocused();
      await page.keyboard.type("/mock hello what is the plan");
      await page.keyboard.press("Enter");
      const log = page.getByRole("log", { name: "Chat in Launch team" });
      await expect(log.getByText(/You wrote: "what is the plan"/)).toBeVisible({ timeout: 20_000 });
      await noSideways(page, "group-chat");
      await shot(page, "kbd-group-chat");
      // The group's menu opens from the keyboard and Esc gives focus back.
      const menuButton = page.getByTestId("group-menu");
      await menuButton.focus();
      await page.keyboard.press("Enter");
      const menu = page.getByRole("menu");
      await expect(menu).toBeVisible();
      await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
      await expect(menuButton).toBeFocused();
    });

    test("the Screen tab", async ({ page, daemon }) => {
      await finishFirstRun(page, daemon);
      const dialog = await paneByKeys(page, "Browser");
      const toggle = dialog.getByTestId("settings-screen");
      await toggle.focus();
      await page.keyboard.press("Space");
      await expect(toggle).toHaveAttribute("aria-checked", "true");
      await page.keyboard.press("Escape");
      await expect(settingsDialog(page)).toBeHidden();
      await openBot(page, "Kivo");
      const details = page.getByRole("button", { name: /Open details/ }).first();
      await details.focus();
      await page.keyboard.press("Enter");
      const panel = page.getByTestId("details-panel");
      const first = panel.getByRole("tab", { name: "Details" });
      await first.focus();
      const screen = panel.getByRole("tab", { name: "Screen" });
      for (let i = 0; i < 6; i++) {
        if (await screen.evaluate((el) => el === document.activeElement)) break;
        await page.keyboard.press("ArrowRight");
        // Radix moves focus between tabs on a timer; a person never types this fast.
        await page.waitForTimeout(150);
      }
      await expect(screen).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("screen-tab")).toBeVisible();
      await noSideways(page, "screen-tab");
      await shot(page, "kbd-screen-tab");
      await tabWalk(page, "screen-tab", 15);
      if (isNarrow(page)) await page.keyboard.press("Escape");
    });
  });
}

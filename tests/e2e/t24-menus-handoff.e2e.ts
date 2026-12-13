import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { type BrowserContext, expect, type Locator, type Page, test } from "@playwright/test";
import { chatLog, composer, createBot, openBot, rosterRow, send } from "./support/app";

// T24 (master plan 5.1, J23 to J25): the bot menu, snooze, pause, Undo, Copy, the hand-off
// dialog and its notes, @ mentions, and the message actions. Runs on the mock engines with a
// built web app (`bun run build` first), on this task's own daemon port. T24_EVIDENCE_DIR,
// when set, saves the screenshots the T24 packet asks for.

const root = resolve(import.meta.dirname, "..", "..");
const port = Number(process.env.KIVOBOT_E2E_PORT ?? 47340);
const evidence = process.env.T24_EVIDENCE_DIR ?? null;

let daemon: ChildProcess | null = null;
let dataDir = "";
let launchUrl = "";
let context: BrowserContext;
let page: Page;

test.describe.configure({ mode: "serial" });
test.setTimeout(120_000);

test.beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "kivobot-e2e-t24-"));
  daemon = spawn("bun", ["run", join(root, "apps/daemon/src/main.ts")], {
    cwd: root,
    env: {
      ...process.env,
      KIVOBOT_DEV: "1",
      KIVOBOT_ENGINES: "none",
      KIVOBOT_PORT: String(port),
      KIVOBOT_DATA_DIR: dataDir,
      KIVOBOT_WORKSPACE_DIR: join(dataDir, "workspaces"),
      KIVOBOT_WEB_DIR: join(root, "apps/web/dist"),
      KIVOBOT_OPEN: "0",
      KIVOBOT_MOCK_DELAY_SCALE: "0.2",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  launchUrl = await new Promise<string>((resolveUrl, reject) => {
    let out = "";
    const timer = setTimeout(() => reject(new Error(`The daemon did not start. ${out}`)), 20_000);
    daemon?.stdout?.on("data", (chunk: Buffer) => {
      out += chunk.toString();
      const match = /Open (http:\/\/\S+)/.exec(out);
      if (match?.[1]) {
        clearTimeout(timer);
        resolveUrl(match[1]);
      }
    });
    daemon?.once("exit", () => reject(new Error(`The daemon stopped. ${out}`)));
  });
  expect(new URL(launchUrl).port).toBe(String(port));
});

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    colorScheme: "dark",
    permissions: ["clipboard-read", "clipboard-write"],
  });
  page = await context.newPage();
  await page.goto(launchUrl);
  await page.getByRole("button", { name: "Get started" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Your name").fill("Sam");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Start chatting with Kivo" }).click();
  await expect(composer(page, "Kivo")).toBeVisible();
});

test.afterAll(async () => {
  await context?.close();
  const proc = daemon;
  daemon = null;
  if (proc && proc.exitCode === null && proc.signalCode === null) {
    const exited = new Promise<void>((done) => proc.once("exit", () => done()));
    proc.kill("SIGTERM");
    const timer = setTimeout(() => proc.kill("SIGKILL"), 10_000);
    await exited;
    clearTimeout(timer);
  }
  rmSync(dataDir, { recursive: true, force: true });
});

async function shot(name: string) {
  if (!evidence) return;
  mkdirSync(evidence, { recursive: true });
  await page.waitForTimeout(400);
  await page.screenshot({ path: join(evidence, `${name}.png`) });
}

async function setScheme(scheme: "dark" | "light") {
  await page.keyboard.press("Meta+k");
  await expect(page.getByTestId("command-palette").getByRole("combobox")).toBeFocused();
  await page.keyboard.type(`Colour scheme: ${scheme === "dark" ? "Dark" : "Light"}`);
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-color-scheme", scheme);
}

const menu = () => page.getByTestId("bot-menu");
/** A notice: the shell's (a list item in the notices list) or the menu's Undo notice. */
const notice = (text: string | RegExp) =>
  page.locator('ol > li, [data-testid="undo-notice"]').filter({ hasText: text });

async function openMenu(bot: string): Promise<Locator> {
  await rosterRow(page, bot).click({ button: "right" });
  await expect(menu()).toBeVisible();
  return menu();
}

function section(name: string): Locator {
  return page.getByRole("navigation", { name: "Bots" }).getByRole("region", { name });
}

test("an only bot: the hand-off dialog offers New bot…", async () => {
  await rosterRow(page, "Kivo").click({ button: "right" });
  await menu().getByRole("menuitem", { name: "Hand off…" }).click();
  const dialog = page.getByRole("dialog", { name: "Hand off from Kivo" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText("Kivo is your only bot.")).toBeVisible();
  await expect(dialog.getByTestId("handoff-new-bot")).toBeVisible();
  await expect(dialog.getByTestId("handoff-submit")).toHaveAttribute("aria-disabled", "true");
  await shot("handoff-empty-1440-dark");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(rosterRow(page, "Kivo")).toBeFocused();
});

test("set up: Researcher and Writer", async () => {
  await createBot(page, { name: "Researcher", runsOn: "Mock B" });
  await createBot(page, { name: "Writer" });
  await openBot(page, "Kivo");
  await send(page, "Kivo", "Find three sources on paper folding.");
  await expect(page.getByTestId("bot-message").last()).toBeVisible({ timeout: 20_000 });
  await expect(rosterRow(page, "Kivo")).toHaveAccessibleName(/idle|done/i, { timeout: 20_000 });
});

test("the menu: four groups, at most twelve items, keyboard alone, Esc back to the row", async () => {
  const row = rosterRow(page, "Writer");
  await row.focus();
  await page.keyboard.press("Shift+F10");
  await expect(menu()).toBeVisible();
  const items = menu().locator('[role="menuitem"]');
  expect(await items.count()).toBeLessThanOrEqual(12);
  await expect(items).toHaveText([
    "New conversation",
    "Pin",
    "Mark unread",
    "Snooze",
    "Pause bot",
    /Hand off…/,
    "Copy",
    "Rename…",
    "Change avatar…",
    /Details/,
    "Hide bot",
    "Delete…",
  ]);
  await expect(menu().getByRole("separator")).toHaveCount(3);
  await expect(items.first()).toBeFocused();
  await expect(menu().getByTestId("bot-menu-delete")).toHaveClass(/text-danger/);
  // Arrow keys move, Right opens the submenu, Left closes it.
  // Radix moves focus a tick after each key, so wait for each step.
  for (const id of ["pin", "markUnread", "snooze"]) {
    await page.keyboard.press("ArrowDown");
    await expect(menu().getByTestId(`bot-menu-${id}`)).toBeFocused();
  }
  await expect(menu().getByTestId("bot-menu-snooze")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("bot-menu-snooze-sub")).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("bot-menu-snooze-sub")).toBeHidden();
  await page.keyboard.press("Escape");
  await expect(menu()).toBeHidden();
  await expect(row).toBeFocused();
});

test("evidence: the menu with each submenu open, dark and light", async () => {
  test.skip(evidence === null, "Set T24_EVIDENCE_DIR to save the screenshots.");
  for (const scheme of ["dark", "light"] as const) {
    await setScheme(scheme);
    await openMenu("Writer");
    await menu().getByTestId("bot-menu-snooze").hover();
    await expect(page.getByTestId("bot-menu-snooze-sub")).toBeVisible();
    await shot(`menu-snooze-${scheme}`);
    // Open the menu again, so the pointer does not cross the Snooze submenu on its way.
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(menu()).toBeHidden();
    await openMenu("Writer");
    await menu().getByTestId("bot-menu-copy").hover();
    await expect(page.getByTestId("bot-menu-copy-sub")).toBeVisible();
    await shot(`menu-copy-${scheme}`);
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(menu()).toBeHidden();
  }
  await setScheme("dark");
});

test("Pin, Unpin, and Undo puts the pin back", async () => {
  await (await openMenu("Writer")).getByRole("menuitem", { name: "Pin" }).click();
  await expect(section("Pinned").getByRole("button", { name: /^Writer,/ })).toBeVisible();
  await expect(rosterRow(page, "Writer")).toBeFocused();
  await (await openMenu("Writer")).getByRole("menuitem", { name: "Unpin" }).click();
  await expect(section("Pinned")).toHaveCount(0);
  await expect(notice("Unpinned Writer")).toBeVisible();
  await notice("Unpinned Writer").getByRole("button", { name: "Undo" }).click();
  await expect(section("Pinned").getByRole("button", { name: /^Writer,/ })).toBeVisible();
  // Unpin again, so the rest of the journey starts from the plain list.
  await (await openMenu("Writer")).getByRole("menuitem", { name: "Unpin" }).click();
  await expect(section("Pinned")).toHaveCount(0);
});

test("Hide, and mod+Z undoes it", async () => {
  await (await openMenu("Writer")).getByRole("menuitem", { name: "Hide bot" }).click();
  await expect(notice("Hid Writer")).toBeVisible();
  await expect(section("Bots").getByRole("button", { name: /^Writer,/ })).toHaveCount(0);
  await page.locator("body").click({ position: { x: 700, y: 400 } });
  await page.keyboard.press("Meta+z");
  await expect(section("Bots").getByRole("button", { name: /^Writer,/ })).toBeVisible();
  await expect(notice("Hid Writer")).toHaveCount(0);
});

test("J24 snooze: presets show real times, the Snoozed group, Undo, and an early wake", async () => {
  await openMenu("Writer");
  await menu().getByTestId("bot-menu-snooze").hover();
  const sub = page.getByTestId("bot-menu-snooze-sub");
  await expect(sub).toBeVisible();
  for (const id of ["oneHour", "threeHours", "tomorrow", "nextWeek"]) {
    await expect(sub.getByTestId(`snooze-${id}`)).toContainText(/\d{1,2}:\d{2}/);
  }
  await expect(sub.getByTestId("snooze-tomorrow")).toContainText(/Tomorrow.*9:00/);
  await sub.getByTestId("snooze-tomorrow").click();

  const group = page.getByTestId("snoozed-group");
  await expect(group).toBeVisible();
  const heading = group.getByRole("button", { name: /Snoozed/ });
  await expect(heading).toHaveAttribute("aria-expanded", "false");
  await expect(heading).toContainText("1");
  // Between midnight and 6:00 AM "Tomorrow" is the day that has just begun (snooze.ts
  // tomorrowDay), so the notice then reads only the time ("until 9:00").
  await expect(notice(/Snoozed Writer until (Tomorrow, )?9:00/)).toBeVisible();

  // mod+Z puts the bot back.
  await page.locator("body").click({ position: { x: 700, y: 400 } });
  await page.keyboard.press("Meta+z");
  await expect(group).toHaveCount(0);
  await expect(section("Bots").getByRole("button", { name: /^Writer,/ })).toBeVisible();

  // Snooze in 1 hour and look inside the group: a clock and the wake time.
  await openMenu("Writer");
  await menu().getByTestId("bot-menu-snooze").hover();
  await page.getByTestId("snooze-oneHour").click();
  await page
    .getByTestId("snoozed-group")
    .getByRole("button", { name: /Snoozed/ })
    .click();
  const snoozedRow = page.getByTestId("snoozed-group").getByRole("button", { name: /^Writer,/ });
  await expect(snoozedRow).toBeVisible();
  await expect(snoozedRow.getByTestId("mark-snoozed")).toContainText(/\d{1,2}:\d{2}/);
  await expect(snoozedRow).toHaveAttribute("aria-describedby", /.+/);
  await shot("snoozed-group-dark");
  await setScheme("light");
  await shot("snoozed-group-light");
  await setScheme("dark");

  // It still works, and a card in a chat the user started wakes it early.
  await snoozedRow.click();
  await send(page, "Writer", "/mock approval");
  const card = page.getByRole("region", { name: "Approval: Run a command" }).last();
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("snoozed-group")).toHaveCount(0);
  await expect(
    chatLog(page, "Writer").getByText("Back from snooze early: this needs you."),
  ).toBeVisible();
  await expect(rosterRow(page, "Writer").getByTestId("mark-back")).toBeVisible();
  await expect(page.getByTestId("snooze-again")).toBeVisible();
  await card.getByRole("button", { name: "Deny" }).click();
  await expect(chatLog(page, "Writer").getByText("You denied this")).toBeVisible();

  // The menu says Snooze again while the mark shows.
  await openMenu("Writer");
  await expect(menu().getByTestId("bot-menu-snooze")).toHaveText("Snooze again");
  await page.keyboard.press("Escape");
});

test("J24 pause: the Paused mark, no new work, Resume in the menu", async () => {
  await (await openMenu("Researcher")).getByRole("menuitem", { name: "Pause bot" }).click();
  await expect(rosterRow(page, "Researcher").getByTestId("mark-paused")).toHaveText("Paused");
  await expect(notice(/Paused Researcher/)).toBeVisible();
  await openBot(page, "Researcher");
  const before = await page.getByTestId("bot-message").count();
  await send(page, "Researcher", "Are you there?");
  await page.waitForTimeout(1500);
  expect(await page.getByTestId("bot-message").count()).toBe(before);
  await expect(rosterRow(page, "Researcher")).toHaveAccessibleName(/^Researcher, idle/);
  await (await openMenu("Researcher")).getByRole("menuitem", { name: "Resume bot" }).click();
  await expect(rosterRow(page, "Researcher").getByTestId("mark-paused")).toHaveCount(0);
  await expect(page.getByTestId("bot-message")).toHaveCount(before + 1, { timeout: 20_000 });
});

test("Copy: Last answer, Bot ID, and Link to this bot, each with a notice", async () => {
  const id = await rosterRow(page, "Researcher").getAttribute("data-bot-id");
  await openMenu("Researcher");
  await menu().getByTestId("bot-menu-copy").hover();
  await page.getByTestId("copy-lastAnswer").click();
  await expect(notice("Copied the last answer")).toBeVisible();
  expect((await page.evaluate(() => navigator.clipboard.readText())).length).toBeGreaterThan(0);
  await openMenu("Researcher");
  await menu().getByTestId("bot-menu-copy").hover();
  await page.getByTestId("copy-id").click();
  await expect(notice("Copied the bot ID")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(id);
  await openMenu("Researcher");
  await menu().getByTestId("bot-menu-copy").hover();
  await page.getByTestId("copy-link").click();
  await expect(notice("Copied the link to Researcher")).toBeVisible();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(
    new RegExp(`/#bot=${id}$`),
  );
});

test("J25 mention: @ opens the list, a chip, a pasted link, and Shared with", async () => {
  await openBot(page, "Kivo");
  const box = composer(page, "Kivo");
  await box.fill("");
  await box.pressSequentially("What did @res");
  const picker = page.getByTestId("mention-picker");
  await expect(picker).toBeVisible();
  await expect(picker.getByRole("option")).toHaveText(["Researcher"]);
  await box.press("Enter");
  await expect(picker).toBeHidden();
  const chip = page.getByTestId("mention-chip");
  await expect(chip).toHaveText(/@Researcher/);
  await expect(box).toHaveValue("What did @Researcher ");
  // The copy notices from the last test sit over the message box until they leave.
  await expect(page.locator("ol > li")).toHaveCount(0, { timeout: 15_000 });
  await shot("mention-chip-dark");
  await setScheme("light");
  await shot("mention-chip-light");
  await setScheme("dark");

  // Removing the chip removes the mention.
  await chip.getByRole("button", { name: "Remove Researcher" }).click();
  await expect(chip).toHaveCount(0);
  await expect(box).toHaveValue("What did ");

  // A pasted bot link becomes the same chip (the clipboard holds Researcher's link).
  await box.focus();
  await page.keyboard.press("Meta+v");
  await expect(chip).toHaveText(/@Researcher/);
  await expect(box).toHaveValue(/@Researcher/);
  await box.pressSequentially("find?");
  await box.press("Enter");
  await expect(chip).toHaveCount(0);
  await expect(chatLog(page, "Kivo").getByText(/What did @Researcher/)).toBeVisible();

  // The details panel lists the grant, and End ends it.
  await page.keyboard.press("Meta+i");
  const grants = page.getByTestId("share-grants");
  await expect(grants.getByTestId("share-grant")).toHaveCount(1, { timeout: 10_000 });
  await expect(grants).toContainText("Reads Researcher’s chat");
  await grants.getByRole("button", { name: /^End/ }).click();
  await expect(grants.getByTestId("share-grant")).toHaveCount(0);
  await page.keyboard.press("Meta+i");
});

test("J23 hand off from Kivo's menu to Researcher; both chats show it", async () => {
  await openBot(page, "Kivo");
  await (await openMenu("Kivo")).getByRole("menuitem", { name: "Hand off…" }).click();
  const dialog = page.getByRole("dialog", { name: "Hand off from Kivo" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("handoff-search")).toBeFocused();
  await expect(dialog.getByTestId("handoff-target")).toHaveCount(2);
  await page.keyboard.type("res");
  await expect(dialog.getByTestId("handoff-target")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(dialog.getByTestId("handoff-target").first()).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await dialog.getByTestId("handoff-note").fill("Check these sources and pick the best one.");
  await dialog.getByTestId("handoff-include-last_task").click();
  await expect(dialog.getByTestId("handoff-preview")).toContainText("User: ");
  await expect(dialog.getByTestId("handoff-preview")).toContainText("What Researcher gets");
  await shot("handoff-dialog-1440-dark");
  // Enter twice before the call returns: one hand-off, not two.
  const notes = chatLog(page, "Kivo").locator('[data-note="handoff_out"]');
  const before = await notes.count();
  await dialog.getByTestId("handoff-note").evaluate((el) => {
    for (let i = 0; i < 2; i++) {
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    }
  });
  await expect(dialog).toBeHidden();
  await expect(notice("Handed off to Researcher")).toBeVisible();
  await expect(notes).toHaveCount(before + 1);

  const out = notes.last();
  await expect(out).toContainText("Handed to");
  await expect(out).toContainText("Researcher");
  await expect(out).toContainText("Check these sources");
  await expect(out.getByTestId("handoff-state")).toHaveAttribute("data-state", "done", {
    timeout: 30_000,
  });
  await expect(out.getByTestId("handoff-result")).toBeVisible();
  await expect(notes).toHaveCount(before + 1);
  await shot("handoff-note-source-dark");
  await setScheme("light");
  await shot("handoff-note-source-light");
  await setScheme("dark");

  await out.getByRole("button", { name: "Open Researcher" }).click();
  const incoming = chatLog(page, "Researcher").locator('[data-note="handoff_in"]').last();
  await expect(incoming).toContainText("Handed over from");
  await expect(incoming).toContainText("Kivo");
  await expect(incoming).toContainText("Check these sources");
  await shot("handoff-note-target-dark");
  await setScheme("light");
  await shot("handoff-note-target-light");
  await setScheme("dark");
  await incoming.getByRole("button", { name: "Open Kivo" }).click();
  await expect(composer(page, "Kivo")).toBeVisible();
});

test("message actions: Quote in reply, Hand off from here…, Retry", async () => {
  await openBot(page, "Kivo");
  const message = page.getByTestId("bot-message").first();
  await message.hover();
  await message.getByRole("button", { name: "Hand off from here…" }).click();
  const dialog = page.getByRole("dialog", { name: "Hand off from Kivo" });
  await expect(dialog.getByTestId("handoff-note")).toHaveValue(/^> /);
  // The action's tooltip can still be open under the dialog; the close button needs no Esc.
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();

  await message.hover();
  await message.getByRole("button", { name: "Quote in reply" }).click();
  await expect(composer(page, "Kivo")).toBeFocused();
  await expect(composer(page, "Kivo")).toHaveValue(/^> /);
  await composer(page, "Kivo").fill("");

  const count = await page.getByTestId("bot-message").count();
  const last = page.getByTestId("bot-message").last();
  await last.hover();
  await last.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("bot-message")).toHaveCount(count + 1, { timeout: 20_000 });
});

test("mod+Shift+H and the palette open the hand-off; New bot… makes the bot and hands off", async () => {
  await openBot(page, "Writer");
  await composer(page, "Writer").click();
  await page.keyboard.press("Meta+Shift+h");
  let dialog = page.getByRole("dialog", { name: "Hand off from Writer" });
  await expect(dialog).toBeVisible();
  // The shortcut again, with the dialog open, keeps the dialog and its note.
  await dialog.getByTestId("handoff-note").fill("Keep this note.");
  await page.keyboard.press("Meta+Shift+h");
  await expect(dialog.getByTestId("handoff-note")).toHaveValue("Keep this note.");
  await expect(dialog.getByTestId("handoff-note")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("Hand off from Writer");
  await page.keyboard.press("Enter");
  dialog = page.getByRole("dialog", { name: "Hand off from Writer" });
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("handoff-new-bot").click();
  const form = page.getByTestId("handoff-new-bot-form");
  await expect(form).toBeVisible();
  await form.getByTestId("handoff-new-bot-name").fill("Editor");
  await form.getByTestId("handoff-note").fill("Tidy the draft.");
  await form.getByTestId("handoff-submit").click();
  await expect(form).toBeHidden();
  await expect(rosterRow(page, "Editor")).toBeVisible();
  await openBot(page, "Editor");
  await expect(chatLog(page, "Editor").locator('[data-note="handoff_in"]')).toContainText("Writer");
});

test("Rename… and Change avatar… from the menu", async () => {
  await (await openMenu("Editor")).getByRole("menuitem", { name: "Rename…" }).click();
  const rename = page.getByRole("dialog", { name: "Rename Editor" });
  await expect(rename.getByTestId("rename-field")).toBeFocused();
  // mod+Shift+H does not open the hand-off dialog over Rename.
  await page.keyboard.press("Meta+Shift+h");
  await expect(page.getByTestId("handoff-dialog")).toHaveCount(0);
  await expect(rename.getByTestId("rename-field")).toBeFocused();
  await rename.getByTestId("rename-field").fill("Proofreader");
  await rename.getByTestId("rename-field").press("Enter");
  await expect(rename).toBeHidden();
  await expect(rosterRow(page, "Proofreader")).toBeVisible();
  await expect(rosterRow(page, "Proofreader")).toBeFocused();
  await (await openMenu("Proofreader")).getByRole("menuitem", { name: "Change avatar…" }).click();
  const avatar = page.getByRole("dialog", { name: "Change Proofreader’s avatar" });
  await expect(avatar).toBeVisible();
  await avatar.getByTestId("avatar-save").click();
  await expect(avatar).toBeHidden();
});

test("the palette lists the menu's items for the open bot", async () => {
  await openBot(page, "Writer");
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("Snooze Writer");
  // Five presets plus Custom, but "This evening" is left out late in the day (snooze.ts).
  const options = page.getByTestId("command-palette").getByRole("option");
  await expect(options.filter({ hasText: "Snooze Writer: Custom" })).toHaveCount(1);
  // Count only the snooze rows; the palette also offers "Search chats for …".
  expect([5, 6]).toContain(await options.filter({ hasText: /^Snooze Writer:/ }).count());
  await page.keyboard.press("Escape");
});

test("1000 px: the hand-off dialog", async () => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await openBot(page, "Kivo");
  await page.keyboard.press("Meta+Shift+h");
  const dialog = page.getByRole("dialog", { name: "Hand off from Kivo" });
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("handoff-target").first().click();
  await shot("handoff-dialog-1000-dark");
  await page.keyboard.press("Escape");
});

test("390 px: the menu and the hand-off dialog are bottom sheets with 44 px targets", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  // The open chat fills the screen; Back shows the roster.
  await page.getByTestId("back-to-roster").click();
  await rosterRow(page, "Writer").click({ button: "right" });
  const sheet = page.getByRole("dialog", { name: "Writer" });
  await expect(sheet).toBeVisible();
  await expect(page.getByTestId("bot-menu-sheet")).toBeVisible();
  await page.waitForTimeout(400); // the sheet's 4 px rise
  const box = await sheet.boundingBox();
  expect(box && Math.round(box.y + box.height)).toBe(844);
  expect(box && Math.round(box.width)).toBe(390);
  for (const button of await sheet.getByRole("button").all()) {
    const b = await button.boundingBox();
    expect(b?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  await shot("menu-390-dark");
  await sheet.getByTestId("bot-menu-snooze").click();
  await expect(sheet.getByTestId("snooze-tomorrow")).toBeVisible();
  await shot("menu-390-snooze-dark");
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(rosterRow(page, "Writer")).toBeFocused();

  // A long press opens the same sheet, and the tap that ends it does not open the chat. The
  // sheet hides the roster from the accessibility tree, so the row is found by its id.
  const writerId = await rosterRow(page, "Writer").getAttribute("data-bot-id");
  const raw = page.locator(`[data-testid="roster-row"][data-bot-id="${writerId}"]`);
  await raw.dispatchEvent("pointerdown", { pointerType: "touch", clientX: 100, clientY: 100 });
  await expect(page.getByRole("dialog", { name: "Writer" })).toBeVisible();
  await raw.dispatchEvent("pointerup", { pointerType: "touch" });
  await raw.dispatchEvent("click");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Writer" })).toBeHidden();
  await expect(composer(page, "Writer")).toHaveCount(0);

  await rosterRow(page, "Kivo").click({ button: "right" });
  await page.getByRole("dialog", { name: "Kivo" }).getByTestId("bot-menu-handOff").click();
  const dialog = page.getByRole("dialog", { name: "Hand off from Kivo" });
  await expect(dialog).toBeVisible();
  await page.waitForTimeout(400);
  const d = await dialog.boundingBox();
  expect(d && Math.round(d.y + d.height)).toBe(844);
  await dialog.getByTestId("handoff-target").first().click();
  for (const el of await dialog.locator("button, input, textarea, [role=option]").all()) {
    if (!(await el.isVisible())) continue;
    const b = await el.boundingBox();
    // Radio inputs are visually hidden; their labels carry the size.
    if ((await el.getAttribute("type")) === "radio") continue;
    expect(b?.height ?? 0).toBeGreaterThanOrEqual(44);
  }
  // The footer stays on screen while the sheet scrolls, so Hand off is never below the fold.
  const submit = dialog.getByTestId("handoff-submit");
  const scroller = page.getByRole("dialog", { name: "Hand off from Kivo" });
  for (const top of [0, 10_000]) {
    await scroller.evaluate((el, y) => el.scrollTo(0, y), top);
    await expect(submit).toBeInViewport({ ratio: 1 });
    const s = await submit.boundingBox();
    expect(s && s.y + s.height).toBeLessThanOrEqual(844);
  }
  await scroller.evaluate((el) => el.scrollTo(0, 0));
  await shot("handoff-dialog-390-dark");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  if (evidence) {
    await setScheme("light");
    await rosterRow(page, "Kivo").click({ button: "right" });
    await page.getByRole("dialog", { name: "Kivo" }).getByTestId("bot-menu-handOff").click();
    await dialog.getByTestId("handoff-target").first().click();
    await shot("handoff-dialog-390-light");
    await page.keyboard.press("Escape");
    await rosterRow(page, "Writer").click({ button: "right" });
    await shot("menu-390-light");
    await page.keyboard.press("Escape");
    await setScheme("dark");
  }
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("light: the hand-off dialog at 1440 px", async () => {
  test.skip(evidence === null, "Set T24_EVIDENCE_DIR to save the screenshots.");
  await setScheme("light");
  await openBot(page, "Kivo");
  await page.keyboard.press("Meta+Shift+h");
  const dialog = page.getByRole("dialog", { name: "Hand off from Kivo" });
  await dialog.getByTestId("handoff-target").first().click();
  await shot("handoff-dialog-1440-light");
  await page.keyboard.press("Escape");
  await setScheme("dark");
});

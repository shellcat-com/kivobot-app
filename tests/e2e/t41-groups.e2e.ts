import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import type { Locator, Page } from "@playwright/test";
import {
  createBot,
  finishFirstRun,
  isNarrow,
  openBot,
  openSettings,
  rosterRow,
} from "./support/app";
import { expect, test } from "./support/fixtures";

// T41 (M2): group chats with the mock bots. Make a group of Kivo and Scout from the roster's
// Groups section, talk to the lead with no @, pick Scout with @, answer Scout's card in the
// group while Scout's own chat links to it, and stop everyone. Screenshots in light and
// dark at each width go to .artifacts/t41/.

const SHOTS = resolve(import.meta.dirname, "../../.artifacts/t41");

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

async function useScheme(page: Page, scheme: "dark" | "light"): Promise<void> {
  const back = page.getByRole("button", { name: "Back to your bots" });
  if (isNarrow(page) && (await back.isVisible())) await back.click();
  await openSettings(page);
  const dialog = page.getByRole("dialog", { name: /^Settings/ });
  await dialog.getByTestId("settings-nav-appearance").click();
  await dialog.getByRole("radio", { name: scheme === "light" ? "Light" : "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", scheme);
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
}

/** Ticks a bot in the group dialog, by its row, as a person does. */
async function pick(dialog: Locator, bot: string): Promise<void> {
  const row = dialog.getByTestId("group-member-option").filter({ hasText: bot });
  await row.click();
  await expect(row.getByRole("checkbox")).toBeChecked();
}

function groupRow(page: Page, name: string): Locator {
  return page
    .getByRole("navigation", { name: "Bots" })
    .getByRole("button", { name: new RegExp(`^${name}, group of`) });
}

function groupBox(page: Page, name: string): Locator {
  return page.getByRole("textbox", { name: `Chat in ${name}` });
}

function groupLog(page: Page, name: string): Locator {
  return page.getByRole("log", { name: `Chat in ${name}` });
}

async function toRoster(page: Page): Promise<void> {
  const back = page.getByRole("button", { name: "Back to your bots" });
  if (isNarrow(page) && (await back.isVisible())) await back.click();
}

async function openGroup(page: Page, name: string): Promise<void> {
  if (await groupBox(page, name).isVisible()) return;
  await toRoster(page);
  await groupRow(page, name).click();
  await expect(groupBox(page, name)).toBeVisible();
}

test("@widths a group chat: the lead answers, @ picks a member, cards and Stop", async ({
  page,
  daemon,
}) => {
  await finishFirstRun(page, daemon);
  await createBot(page, { name: "Scout", runsOn: "Mock B" });

  // New group, from the Groups section's heading.
  await toRoster(page);
  await page.getByTestId("new-group").click();
  const dialog = page.getByRole("dialog", { name: "New group" });
  await expect(dialog).toBeVisible();
  await dialog.getByRole("textbox", { name: "Name" }).fill("Launch team");
  const create = dialog.getByRole("button", { name: "Create group" });
  await pick(dialog, "Kivo");
  // One bot is not a group yet.
  await expect(create).toHaveAttribute("aria-disabled", "true");
  await pick(dialog, "Scout");
  await expect(dialog.getByRole("combobox", { name: "Lead" })).toContainText("Kivo");
  await create.click();
  await expect(dialog).toBeHidden();

  // The group chat opens, and the roster has the group under Groups.
  const box = groupBox(page, "Launch team");
  await expect(box).toBeVisible();
  await expect(page.getByTestId("group-empty")).toContainText("goes to Kivo, the lead");
  const members = page.getByTestId("group-members");
  await expect(members).toContainText("Kivo");
  await expect(members).toContainText("Scout");

  // No @: the lead answers, in the group, with its name above the answer.
  await box.fill("/mock hello what is the plan");
  await expect(page.getByTestId("group-goes-to")).toHaveText(/^Goes to Kivo, the lead/);
  await box.press("Enter");
  const log = groupLog(page, "Launch team");
  await expect(log.getByText(/You wrote: "what is the plan"/)).toBeVisible();
  await expect(log.getByTestId("group-speaker").filter({ hasText: "Kivo" }).first()).toBeVisible();
  await shot(page, "group-chat");

  // @ lists the group's members; picking Scout sends the message to Scout only.
  await box.fill("@Sc");
  const picker = page.getByTestId("mention-picker");
  await expect(picker.getByRole("option", { name: /Scout/ })).toBeVisible();
  await picker.getByRole("option", { name: /Scout/ }).dispatchEvent("pointerdown");
  await expect(box).toHaveValue("@Scout ");
  await expect(page.getByTestId("mention-chip")).toBeVisible();
  // The chip stays while the text still names Scout.
  await box.fill("@Scout /mock approval");
  await expect(page.getByTestId("mention-chip")).toBeVisible();
  await expect(page.getByTestId("group-goes-to")).toHaveText("Goes to Scout");
  await box.press("Enter");

  // Scout's card shows in the group with Scout's name, and the group needs you.
  const card = page.getByRole("region", { name: "Approval: Run a command" }).last();
  await expect(card).toBeVisible();
  await expect(page.getByText("Scout asks")).toBeVisible();
  await shot(page, "group-card");
  await toRoster(page);
  await expect(groupRow(page, "Launch team")).toHaveAccessibleName(/Needs you/);
  await shot(page, "group-roster");

  // Scout's own chat links to the group, and has no card of its own.
  await openBot(page, "Scout");
  const note = page.getByTestId("group-card-note");
  await expect(note).toContainText("In the group Launch team");
  await expect(page.getByRole("button", { name: "Allow once" })).toHaveCount(0);
  await note.getByRole("button", { name: "Open Launch team" }).click();
  await expect(box).toBeVisible();
  await page
    .getByRole("region", { name: "Approval: Run a command" })
    .last()
    .getByRole("button", { name: "Allow once" })
    .click();
  await expect(log.getByText("Done. The build folder is gone.")).toBeVisible();
  await toRoster(page);
  await expect(groupRow(page, "Launch team")).not.toHaveAccessibleName(/Needs you/);

  // A long answer: Stop everyone ends it.
  await openGroup(page, "Launch team");
  await box.fill("/mock long");
  await box.press("Enter");
  const stop = page.getByRole("button", { name: "Stop everyone" });
  await expect(stop).toBeVisible();
  await stop.click();
  await expect(log.getByText(/Stopped\./)).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop everyone" })).toHaveCount(0);

  // Kivo's own chat holds none of the group's messages.
  await openBot(page, "Kivo");
  await expect(
    page.getByRole("log", { name: "Chat with Kivo" }).getByText(/what is the plan/),
  ).toHaveCount(0);

  // Light and dark, in the group chat.
  await openGroup(page, "Launch team");
  await shot(page, "group-chat-end");
  await useScheme(page, "light");
  await openGroup(page, "Launch team");
  await shot(page, "group-chat-end");
  await toRoster(page);
  await shot(page, "group-roster");
  await openGroup(page, "Launch team");
  await page.getByTestId("group-header-pill").click();
  await expect(page.getByRole("dialog", { name: "Edit Launch team" })).toBeVisible();
  await shot(page, "group-edit");
  await page.keyboard.press("Escape");
  await useScheme(page, "dark");
  await openGroup(page, "Launch team");
  await page.getByTestId("group-header-pill").click();
  await expect(page.getByRole("dialog", { name: "Edit Launch team" })).toBeVisible();
  await shot(page, "group-edit");
  await page.keyboard.press("Escape");
});

test("deleting a group keeps the bots", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  await createBot(page, { name: "Scout", runsOn: "Mock B" });
  await page.getByTestId("new-group").click();
  const dialog = page.getByRole("dialog", { name: "New group" });
  await dialog.getByRole("textbox", { name: "Name" }).fill("Pair");
  await pick(dialog, "Kivo");
  await pick(dialog, "Scout");
  await dialog.getByRole("button", { name: "Create group" }).click();
  await expect(groupBox(page, "Pair")).toBeVisible();

  // The slim rail lists the group too, and opens it.
  await openBot(page, "Scout");
  await page.getByTestId("sidebar-toggle").click();
  const railGroup = page.getByTestId("rail-group");
  await expect(railGroup).toHaveAccessibleName(/^Pair, group of 2/);
  await shot(page, "group-rail");
  await railGroup.click();
  await expect(groupBox(page, "Pair")).toBeVisible();
  await expect(railGroup).toHaveAttribute("aria-current", "page");
  await page.getByRole("button", { name: /^Expand/ }).click();

  await page.getByTestId("group-menu").click();
  await page.getByRole("menuitem", { name: "Delete group" }).click();
  const confirm = page.getByRole("dialog", { name: "Delete Pair?" });
  await confirm.getByRole("button", { name: "Delete group" }).click();
  await expect(confirm).toBeHidden();
  await expect(groupRow(page, "Pair")).toHaveCount(0);
  await expect(groupBox(page, "Pair")).toHaveCount(0);
  await expect(rosterRow(page, "Scout")).toBeVisible();
});

import {
  composer,
  createBot,
  endShot,
  finishFirstRun,
  isNarrow,
  rosterRow,
  send,
} from "./support/app";
import { expect, test } from "./support/fixtures";

// J2, master plan 5.1: New bot (button or Cmd+N) opens a dialog with name, shape, colour,
// and "runs on". Create adds the bot and opens its chat. The job goes in the first message.

test("J2 create a bot and give it a job @widths", async ({ page, daemon }, testInfo) => {
  await finishFirstRun(page, daemon);

  if (!isNarrow(page)) {
    // The keyboard path opens the same dialog.
    await page.keyboard.press("ControlOrMeta+n");
    const dialog = page.getByRole("dialog", { name: "New bot" });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Create bot" })).toBeDisabled();
    await expect(dialog.getByText("Give the bot a name first.")).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
  }

  await createBot(page, { name: "Researcher", shape: "Fox", colour: "Teal", runsOn: "Mock B" });
  await expect(page.getByRole("main").getByText("Mock B", { exact: true })).toBeVisible();

  await send(page, "Researcher", "/mock hello Find three facts about otters");
  const log = page.getByRole("log", { name: "Chat with Researcher" });
  await expect(log.getByText("/mock hello Find three facts about otters")).toBeVisible();
  await expect(log.getByText(/This is Mock B, the mock engine/)).toBeVisible();
  await expect(composer(page, "Researcher")).toBeEditable();

  if (!isNarrow(page)) {
    await expect(rosterRow(page, "Researcher")).toBeVisible();
    await expect(rosterRow(page, "Kivo")).toBeVisible();
  }
  await endShot(page, testInfo, "j02-create-bot");
});

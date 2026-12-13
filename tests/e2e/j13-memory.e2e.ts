import { endShot, finishFirstRun } from "./support/app";
import { expect, test } from "./support/fixtures";

// J13, master plan 5.1: the Memory tab shows the bot's file and the shared file. The user
// edits, saves, and the change is still there after a reload.

test("J13 the bot's memory is edited and saved", async ({ page, daemon }, testInfo) => {
  await finishFirstRun(page, daemon);
  await page.getByRole("button", { name: /Open details/ }).click();
  const panel = page.getByRole("complementary", { name: "Kivo's details" });
  await panel.getByRole("tab", { name: "Memory" }).click();

  const own = panel.getByRole("region", { name: "Kivo's memory" });
  const shared = panel.getByRole("region", { name: "Shared facts" });
  await expect(own.getByRole("heading", { name: "Rules" })).toBeVisible();
  await expect(shared.getByRole("heading", { name: "About the user" })).toBeVisible();

  await own.getByRole("button", { name: "Edit Kivo's memory" }).click();
  const editor = own.getByRole("textbox", { name: "Edit Kivo's memory" });
  await editor.fill("# Job\n\n# Rules\n\n- Answer in one line.\n\n# Preferences\n\n# Work log\n");
  await own.getByRole("button", { name: "Save" }).click();
  await expect(own.getByText("Answer in one line.")).toBeVisible();
  await expect(own.getByRole("textbox")).toHaveCount(0);

  await page.reload();
  await page.getByRole("button", { name: /Open details/ }).click();
  const again = page.getByRole("complementary", { name: "Kivo's details" });
  await again.getByRole("tab", { name: "Memory" }).click();
  await expect(
    again.getByRole("region", { name: "Kivo's memory" }).getByText("Answer in one line."),
  ).toBeVisible();
  await endShot(page, testInfo, "j13-memory");
});

test("J13 the shared facts hold the name from the first run", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon, { name: "Sam" });
  await page.getByRole("button", { name: /Open details/ }).click();
  const panel = page.getByRole("complementary", { name: "Kivo's details" });
  await panel.getByRole("tab", { name: "Memory" }).click();
  await expect(panel.getByRole("region", { name: "Shared facts" })).toContainText("Name: Sam", {
    timeout: 5_000,
  });
});

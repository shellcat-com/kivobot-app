import { chatLog, endShot, finishFirstRun } from "./support/app";
import { expect, test } from "./support/fixtures";

// J12, master plan 5.1, as far as the mock engine allows: a routine for every weekday at
// nine is created in the Routines tab, appears in the list, and Run now runs it once.
// The mock engine has no scenario that calls routine_create, so the bot-made path is not
// covered here (see the T14 handoff).

test("J12 a weekday routine is created and Run now runs it", async ({ page, daemon }, testInfo) => {
  await finishFirstRun(page, daemon);
  await page.getByRole("button", { name: /Open details/ }).click();
  const panel = page.getByRole("complementary", { name: "Kivo's details" });
  await panel.getByRole("tab", { name: "Routines" }).click();
  await expect(
    panel.getByText("No routines. Ask Kivo to do something on a schedule."),
  ).toBeVisible();

  await panel.getByRole("button", { name: "New routine" }).click();
  const editor = page.getByRole("dialog", { name: "New routine for Kivo" });
  await editor.getByRole("textbox", { name: "Name" }).fill("Morning check");
  await editor
    .getByRole("textbox", { name: "What should Kivo do?" })
    .fill("/mock hello morning check");
  // The default is the demo's schedule: every weekday at nine.
  await expect(editor.getByRole("combobox", { name: "Repeats" })).toHaveText(/Every weekday/);
  await expect(editor.getByRole("textbox", { name: "Time" })).toHaveValue("09:00");
  await expect(editor.getByText("At 09:00 AM, Monday through Friday")).toBeVisible();
  await editor.getByRole("button", { name: "Create routine" }).click();
  await expect(editor).toBeHidden();

  const row = panel.getByRole("button", {
    name: /^Morning check At 09:00 AM, Monday through Friday/,
  });
  await expect(row).toBeVisible();
  await expect(panel.getByRole("switch", { name: "Run Morning check on schedule" })).toBeChecked();
  const log = chatLog(page, "Kivo");
  await expect(log.getByText(/Saved routine "Morning check"/)).toBeVisible();

  await row.click();
  await panel.getByRole("button", { name: "Run now" }).click();
  await expect(log.getByText(/Routine "Morning check" started/)).toBeVisible();
  await expect(log.getByText(/You wrote: "morning check"/)).toBeVisible();
  const history = panel.getByRole("region", { name: "Last ten runs" });
  await expect(history.getByRole("listitem")).toHaveCount(1);
  await expect(history).toContainText("Started with Run now.");
  await endShot(page, testInfo, "j12-routine");
});

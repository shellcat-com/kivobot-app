import { chatLog, endShot, finishFirstRun, send } from "./support/app";
import { expect, test } from "./support/fixtures";

// J6, master plan 5.1: a card shows one to four questions with options. The user picks and
// the bot continues.

test("J6 question answered from the card @widths", async ({ page, daemon }, testInfo) => {
  await finishFirstRun(page, daemon);
  const log = chatLog(page, "Kivo");

  await send(page, "Kivo", "/mock question");
  const colour = page.getByRole("group", { name: "Which colour should the button be?" }).last();
  const sizes = page.getByRole("group", { name: /Which sizes do you need\?/ }).last();
  await expect(colour).toBeVisible();
  const submit = page.getByRole("button", { name: "Send answer" });
  await expect(submit).toBeDisabled();

  await colour.getByRole("button", { name: "Teal" }).click();
  await sizes.getByRole("button", { name: "Small" }).click();
  await sizes.getByRole("button", { name: "Large" }).click();
  await submit.click();

  await expect(log.getByText("Got it: a teal button in small, large.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Send answer" })).toHaveCount(0);
  await endShot(page, testInfo, "j06-question");
});

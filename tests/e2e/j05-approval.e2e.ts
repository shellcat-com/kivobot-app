import {
  chatLog,
  endShot,
  finishFirstRun,
  isNarrow,
  rosterRow,
  send,
  waitOutCardGuard,
} from "./support/app";
import { expect, test } from "./support/fixtures";

// J5, master plan 5.1: a card shows the exact command. Allow once, Always allow, Deny. The
// roster row moves to Needs you while the card is open.

test("J5 approval allowed once, then denied @widths", async ({ page, daemon }, testInfo) => {
  await finishFirstRun(page, daemon);
  const log = chatLog(page, "Kivo");

  await send(page, "Kivo", "/mock approval");
  const card = page.getByRole("region", { name: "Approval: Run a command" }).last();
  await expect(card.getByText("rm -rf build")).toBeVisible();
  await expect(card.getByText(/This deletes the build folder/)).toBeVisible();
  await expect(card.getByRole("button", { name: "Always allow" })).toBeVisible();
  if (!isNarrow(page)) {
    await expect(rosterRow(page, "Kivo")).toHaveAccessibleName(/needs you/);
  }
  await card.getByRole("button", { name: "Allow once" }).click();
  await expect(log.getByText("You allowed this")).toBeVisible();
  await expect(log.getByText("Done. The build folder is gone.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Allow once" })).toHaveCount(0);

  await send(page, "Kivo", "/mock approval");
  const second = page.getByRole("region", { name: "Approval: Run a command" }).last();
  await expect(second.getByRole("button", { name: "Deny" })).toBeVisible();
  await waitOutCardGuard(page);
  await second.getByRole("button", { name: "Deny" }).click();
  await expect(log.getByText("You denied this")).toBeVisible();
  await expect(log.getByText("Okay. I left the build folder alone.")).toBeVisible();
  if (!isNarrow(page)) {
    await expect(rosterRow(page, "Kivo")).not.toHaveAccessibleName(/needs you/);
  }
  await endShot(page, testInfo, "j05-approval");
});

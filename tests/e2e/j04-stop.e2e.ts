import { chatLog, endShot, finishFirstRun, isNarrow, send } from "./support/app";
import { expect, test } from "./support/fixtures";

// J4, master plan 5.1: Stop (button or Cmd+.) ends the turn and a note says so.

test.use({ delayScale: 1 });

test("J4 stop ends the turn with a note @widths", async ({ page, daemon }, testInfo) => {
  await finishFirstRun(page, daemon);
  const log = chatLog(page, "Kivo");

  await send(page, "Kivo", "/mock long");
  await expect(log.getByText("This is a long reply for testing the stream.")).toBeVisible();

  if (isNarrow(page)) {
    await page.getByRole("button", { name: "Stop" }).click();
  } else {
    await page.keyboard.press("ControlOrMeta+.");
  }
  await expect(log.getByText(/Stopped\./)).toBeVisible();
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
  await expect(log.getByText("That is the end of the long reply.")).toBeHidden();

  // The next message works.
  await send(page, "Kivo", "/mock hello after the stop");
  await expect(log.getByText(/You wrote: "after the stop"/)).toBeVisible();
  await endShot(page, testInfo, "j04-stop");
});

test("J4 the Stop button ends the turn", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  const log = chatLog(page, "Kivo");
  await send(page, "Kivo", "/mock long");
  await expect(log.getByText("This is a long reply for testing the stream.")).toBeVisible();
  await page.getByRole("button", { name: "Stop" }).click();
  await expect(log.getByText(/Stopped\./)).toBeVisible();
});

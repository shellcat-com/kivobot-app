import { chatLog, endShot, finishFirstRun, send } from "./support/app";
import { expect, test } from "./support/fixtures";

// J14, master plan 5.1: /new starts a new session. A divider appears. Memory stays, and the
// earlier messages stay in the one continuous chat.

test("J14 /new resets the conversation with a divider", async ({ page, daemon }, testInfo) => {
  await finishFirstRun(page, daemon);
  const log = chatLog(page, "Kivo");

  await send(page, "Kivo", "/mock hello before the reset");
  await expect(log.getByText(/You wrote: "before the reset"/)).toBeVisible();

  await send(page, "Kivo", "/new");
  await expect(log.getByText(/New conversation/)).toBeVisible();
  await expect(log.getByText(/Memory stays/)).toBeVisible();
  // The earlier messages are still in the chat above the divider.
  await expect(log.getByText(/You wrote: "before the reset"/)).toBeVisible();

  await send(page, "Kivo", "/mock hello after the reset");
  await expect(log.getByText(/You wrote: "after the reset"/)).toBeVisible();
  await endShot(page, testInfo, "j14-reset");
});

import {
  chatLog,
  composer,
  endShot,
  finishFirstRun,
  isNarrow,
  rosterRow,
  send,
} from "./support/app";
import { expect, test } from "./support/fixtures";

// J3, master plan 5.1: the message appears at once, the bot shows Working with the current
// action, text streams, tool calls collapse into an activity line that opens to cards, and
// the roster line updates when the run ends.

test.use({ delayScale: 1 });

test("J3 chat with streaming and tool activity @widths", async ({ page, daemon }, testInfo) => {
  await finishFirstRun(page, daemon);
  const log = chatLog(page, "Kivo");

  await send(page, "Kivo", "/mock tools");
  await expect(log.getByText("/mock tools")).toBeVisible();
  await expect(composer(page, "Kivo")).toHaveValue("");

  // While it works, the activity line names the current action and Stop replaces Send.
  await expect(log.getByRole("button", { name: /Now: / })).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
  if (!isNarrow(page)) {
    await expect(rosterRow(page, "Kivo")).toHaveAccessibleName(/^Kivo, working: /);
  }

  await expect(log.getByText("Done. I ran 2 commands and edited 1 file.")).toBeVisible();
  const activity = log.getByRole("button", {
    name: "Read 1 file, searched 1 time, ran 2 commands, edited 1 file, 1 failed",
  });
  await expect(activity).toBeVisible();
  await expect(page.getByRole("button", { name: "Send" })).toBeVisible();

  // The activity line opens to one card per tool call.
  await activity.click();
  await expect(log.getByText("Read package.json")).toBeVisible();
  await expect(log.getByText("Edit src/app.ts")).toBeVisible();
  await expect(log.getByText("Run bun test").first()).toBeVisible();

  if (!isNarrow(page)) {
    await expect(rosterRow(page, "Kivo")).toHaveAccessibleName(/^Kivo, (done|idle)/);
  }
  await endShot(page, testInfo, "j03-chat");
});

test("J3 text streams in pieces", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  const log = chatLog(page, "Kivo");
  await send(page, "Kivo", "/mock long");
  const reply = log.getByText("This is a long reply for testing the stream.");
  await expect(reply).toBeVisible();
  const first = ((await log.textContent()) ?? "").length;
  await expect
    .poll(async () => ((await log.textContent()) ?? "").length, { timeout: 5_000 })
    .toBeGreaterThan(first + 50);
  // The reply is still going, so this is a stream and not one block.
  await expect(log.getByText("That is the end of the long reply.")).toBeHidden();
  await page.getByRole("button", { name: "Stop" }).click();
});

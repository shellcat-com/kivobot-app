import { chatLog, endShot, finishFirstRun, send } from "./support/app";
import { expect, test } from "./support/fixtures";

// J15, master plan 5.1 and definition of done 4: a reload mid-stream loses and doubles
// nothing, an engine crash fails the run with the reason and the next message works, and a
// daemon restart mid-run keeps history, runs queued work, and marks interrupted work
// without running it again.

const END = "That is the end of the long reply.";

test.describe("J15 recovery", () => {
  test.use({ delayScale: 0.4 });

  test("a reload mid-stream continues the reply without loss or doubling", async ({
    page,
    daemon,
  }, testInfo) => {
    await finishFirstRun(page, daemon);
    const log = chatLog(page, "Kivo");
    await send(page, "Kivo", "/mock long");
    await expect(log.getByRole("heading", { name: "Part 2" })).toBeVisible({ timeout: 20_000 });
    await expect(log.getByText(END)).toBeHidden();

    await page.reload();
    await expect(log.getByText(END)).toBeVisible({ timeout: 45_000 });
    for (let part = 1; part <= 12; part++) {
      await expect(log.getByRole("heading", { name: `Part ${part}`, exact: true })).toHaveCount(1);
    }
    await expect(log.getByText("This is a long reply for testing the stream.")).toHaveCount(1);
    await expect(log.getByText(END)).toHaveCount(1);
    await endShot(page, testInfo, "j15-reload");
  });

  test("an engine crash fails the run with the reason, and the next message works", async ({
    page,
    daemon,
  }, testInfo) => {
    await finishFirstRun(page, daemon);
    const log = chatLog(page, "Kivo");
    await send(page, "Kivo", "/mock crash");
    // The core retries a crashed run once when no risky tool had started (master plan 4.5),
    // so the engine dies twice before the run fails.
    await expect(log.getByText(/The engine stopped unexpectedly \(exit code 1\)/)).toBeVisible({
      timeout: 15_000,
    });
    await expect(log.getByRole("button", { name: "Try again" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Send" })).toBeVisible();

    await send(page, "Kivo", "/mock hello after the crash");
    await expect(log.getByText(/You wrote: "after the crash"/)).toBeVisible();
    await endShot(page, testInfo, "j15-engine-crash");
  });

  test("a daemon restart mid-run keeps history, runs queued work, and repeats nothing", async ({
    page,
    daemon,
  }, testInfo) => {
    await finishFirstRun(page, daemon);
    const log = chatLog(page, "Kivo");
    await send(page, "Kivo", "/mock hello before the restart");
    await expect(log.getByText(/You wrote: "before the restart"/)).toBeVisible();

    await send(page, "Kivo", "/mock long");
    await expect(log.getByRole("heading", { name: "Part 1" })).toBeVisible({ timeout: 20_000 });
    // Sent while Kivo works, so it waits in the queue.
    await send(page, "Kivo", "/mock hello queued work");
    await expect(log.getByText("/mock hello queued work")).toBeVisible();

    // The daemon dies without warning, then starts again on the same data folder.
    await daemon.kill();
    await expect(page.getByText("Reconnecting to KivoBot").first()).toBeVisible();
    await daemon.start();

    // The tab keeps its session across the restart and reconnects by itself.
    await expect(page.getByText("Reconnecting to KivoBot")).toHaveCount(0, { timeout: 30_000 });
    await expect(log.getByText(/You wrote: "queued work"/)).toBeVisible({ timeout: 20_000 });
    await expect(log.getByText(/You wrote: "before the restart"/)).toBeVisible();
    await expect(
      log.getByText("KivoBot stopped while this was running. It was not run again."),
    ).toBeVisible();
    // The interrupted reply never runs again. Text from the last second before the kill may
    // be lost (it is saved about once a second), so the start shows at most once.
    await page.waitForTimeout(2_000);
    expect(
      await log.getByText("This is a long reply for testing the stream.").count(),
    ).toBeLessThan(2);
    await expect(log.getByRole("heading", { name: "Part 12" })).toHaveCount(0);
    await expect(log.getByText(END)).toHaveCount(0);

    // A reload shows the same history.
    await page.reload();
    await expect(log.getByText(/You wrote: "queued work"/)).toBeVisible();
    await expect(log.getByText(END)).toHaveCount(0);
    await endShot(page, testInfo, "j15-daemon-restart");
  });
});

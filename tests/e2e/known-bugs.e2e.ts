import {
  chatLog,
  createBot,
  endShot,
  finishFirstRun,
  openBot,
  rosterRow,
  send,
} from "./support/app";
import { expect, test } from "./support/fixtures";

// Bugs found by T14 (B2 and B3). Both are fixed, and each test stays as a check that the bug
// does not come back. A new bug goes here as a test with `test.fail`, which comes out when
// the bug is fixed.

test("a decided approval card stays in the chat after a reload", async ({ page, daemon }) => {
  await finishFirstRun(page, daemon);
  const log = chatLog(page, "Kivo");
  await send(page, "Kivo", "/mock approval");
  await page.getByRole("button", { name: "Allow once" }).click();
  await expect(log.getByText("Done. The build folder is gone.")).toBeVisible();
  await page.reload();
  await expect(log.getByText("Done. The build folder is gone.")).toBeVisible();
  await expect(log.getByText("You allowed this")).toBeVisible({ timeout: 5_000 });
});

test("roster rows stay inside the sidebar when a preview is long", async ({
  page,
  daemon,
}, testInfo) => {
  await finishFirstRun(page, daemon);
  await createBot(page, { name: "Researcher", runsOn: "Mock B" });
  await send(page, "Researcher", "/mock hello a message long enough to need more than one line");
  await expect(chatLog(page, "Researcher").getByText(/You wrote:/)).toBeVisible();
  await openBot(page, "Kivo");
  const aside = page.getByRole("complementary", { name: "Your bots" });
  const sidebar = await aside.boundingBox();
  const right = (sidebar?.x ?? 0) + (sidebar?.width ?? 0);
  for (const bot of ["Kivo", "Researcher"]) {
    const row = await rosterRow(page, bot).boundingBox();
    const name = await rosterRow(page, bot).getByText(bot, { exact: true }).first().boundingBox();
    expect(name, `${bot}'s name is on screen`).not.toBeNull();
    expect(name?.x ?? -1, `${bot}'s name starts inside the sidebar`).toBeGreaterThanOrEqual(
      sidebar?.x ?? 0,
    );
    expect(
      (row?.x ?? 0) + (row?.width ?? Number.POSITIVE_INFINITY),
      `${bot}'s row ends inside the sidebar`,
    ).toBeLessThanOrEqual(right);
  }
  // The roster cannot scroll sideways: its content is no wider than its pane.
  // The region named Your bots is the scrolling pane.
  const overflow = await aside
    .getByRole("region", { name: "Your bots" })
    .evaluate((pane) => pane.scrollWidth - pane.clientWidth);
  expect(overflow, "the roster's content is no wider than the roster").toBeLessThanOrEqual(0);
  await endShot(page, testInfo, "roster-long-preview");
});

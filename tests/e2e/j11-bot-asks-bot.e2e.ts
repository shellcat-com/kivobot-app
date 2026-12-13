import { chatLog, createBot, endShot, finishFirstRun, openBot, send } from "./support/app";
import { expect, test } from "./support/fixtures";

// J11, master plan 5.1: the user asks Kivo to get something from Researcher. Kivo calls
// team_ask over MCP. Both chats show the request and the reply.

test("J11 Kivo asks Researcher through team_ask", async ({ page, daemon }, testInfo) => {
  await finishFirstRun(page, daemon);
  await createBot(page, { name: "Researcher", runsOn: "Mock B" });

  await openBot(page, "Kivo");
  await send(page, "Kivo", "/mock peer Researcher What is new today?");
  const kivo = chatLog(page, "Kivo");
  await expect(kivo.getByText(/^Researcher says: /)).toBeVisible({ timeout: 20_000 });
  // The mock engine behind Researcher echoes the question, so the answer proves it arrived.
  await expect(kivo.getByText(/Researcher says: .*What is new today\?/)).toBeVisible();
  await expect(
    kivo.getByRole("button", { name: /^Used 1 tool|Ask Researcher|1 tool/ }),
  ).toBeVisible();
  await endShot(page, testInfo, "j11-kivo");

  await openBot(page, "Researcher");
  const researcher = chatLog(page, "Researcher");
  await expect(researcher.getByText("What is new today?").first()).toBeVisible();
  await expect(researcher.getByText(/This is Mock B, the mock engine/)).toBeVisible();
  await endShot(page, testInfo, "j11-researcher");
});

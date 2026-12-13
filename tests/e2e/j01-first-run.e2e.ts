import { endShot, launch, rosterRow } from "./support/app";
import { expect, test } from "./support/fixtures";

// J1, master plan 5.1: welcome, the engine check, the user's name, the primary bot's engine
// with the best ready one preselected, then the chat with Kivo.

test("J1 first run ends in Kivo's chat @widths", async ({ page, daemon }, testInfo) => {
  await launch(page, daemon);
  await expect(page.getByRole("heading", { name: "Welcome to KivoBot" })).toBeVisible();
  // The one-time key leaves the address bar once it is traded for the cookie.
  await expect(page).not.toHaveURL(/#k=/);
  await page.getByRole("button", { name: "Get started" }).click();

  await expect(page.getByRole("heading", { name: "Agent programs on this Mac" })).toBeVisible();
  const engines = page.getByRole("main").getByRole("listitem");
  await expect(engines.filter({ hasText: "Mock A" })).toContainText("Ready");
  await expect(engines.filter({ hasText: "Mock B" })).toContainText("Ready");
  await expect(engines.filter({ hasText: "Mock C" })).toContainText("Not installed");
  await page.getByRole("button", { name: "Continue" }).click();

  const next = page.getByRole("button", { name: "Continue" });
  await expect(next).toBeDisabled();
  await page.getByLabel("Your name").fill("Sam");
  await next.click();

  await expect(page.getByRole("heading", { name: "Meet Kivo, your first bot" })).toBeVisible();
  // The best ready engine is preselected. One that is not installed cannot be picked.
  await expect(page.getByRole("radio", { name: "Mock A" })).toBeChecked();
  await expect(page.getByRole("radio", { name: /Mock C/ })).toBeDisabled();
  await page.getByRole("button", { name: "Start chatting with Kivo" }).click();

  await expect(page.getByRole("textbox", { name: "Message Kivo" })).toBeVisible();
  await expect(page.getByRole("log", { name: "Chat with Kivo" })).toBeVisible();
  await endShot(page, testInfo, "j01-first-run");

  // After a reload the app opens on the chat, not the first run again.
  await page.reload();
  await expect(page.getByRole("heading", { name: "Welcome to KivoBot" })).toBeHidden();
  if ((page.viewportSize()?.width ?? 1440) >= 840) {
    await expect(rosterRow(page, "Kivo")).toBeVisible();
  } else {
    await expect(page.getByRole("button", { name: /^Kivo,/ })).toBeVisible();
  }
});

test("J1 Kivo starts the chat by asking what it should own", async ({ page, daemon }) => {
  await launch(page, daemon);
  await page.getByRole("button", { name: "Get started" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Your name").fill("Sam");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Start chatting with Kivo" }).click();
  const log = page.getByRole("log", { name: "Chat with Kivo" });
  // A stored message, with no model turn: it is there at once and nothing is running.
  await expect(log.getByText("Kivo:")).toBeVisible({ timeout: 8_000 });
  await expect(log.getByText("What should I own for you?")).toBeVisible();
  await expect(log.getByTestId("bot-message")).toHaveCount(1);
});

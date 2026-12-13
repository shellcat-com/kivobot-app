import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, type Page, test } from "@playwright/test";

// J19 (master plan 5.1): New bot, "Start from a template", pick Researcher, create it, and
// the bot's first message is in its chat. Runs on the dev mock engines with a built web app
// (`bun run build` first). KIVOBOT_E2E_PORT picks the daemon's port. T17_EVIDENCE_DIR, when
// set, makes the test save the screenshots named in the T17 packet.
//
// The file is named .e2e.ts, not .spec.ts, so `bun test` (which finds .spec.ts files) does
// not load it. The Playwright config needs testMatch to include .e2e.ts.

const root = resolve(import.meta.dirname, "..", "..");
const port = Number(process.env.KIVOBOT_E2E_PORT ?? 47270);
const evidence = process.env.T17_EVIDENCE_DIR ?? null;

let daemon: ChildProcess | null = null;
let dataDir = "";
let launchUrl = "";
// The launch key works once, so one page does the first run and every test reuses it.
let page: Page;

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  dataDir = mkdtempSync(join(tmpdir(), "kivobot-e2e-t17-"));
  daemon = spawn("bun", ["run", join(root, "apps/daemon/src/main.ts")], {
    cwd: root,
    env: {
      ...process.env,
      KIVOBOT_DEV: "1",
      // Only the mock connections: the daemon never probes the real engines on this Mac.
      KIVOBOT_ENGINES: "none",
      KIVOBOT_PORT: String(port),
      KIVOBOT_DATA_DIR: dataDir,
      KIVOBOT_WORKSPACE_DIR: join(dataDir, "workspaces"),
      KIVOBOT_WEB_DIR: join(root, "apps/web/dist"),
      KIVOBOT_OPEN: "0",
    },
    stdio: ["ignore", "pipe", "inherit"],
  });
  launchUrl = await new Promise<string>((resolveUrl, reject) => {
    let out = "";
    const timer = setTimeout(() => reject(new Error(`The daemon did not start. ${out}`)), 20_000);
    daemon?.stdout?.on("data", (chunk: Buffer) => {
      out += chunk.toString();
      const match = /Open (http:\/\/\S+)/.exec(out);
      if (match?.[1]) {
        clearTimeout(timer);
        resolveUrl(match[1]);
      }
    });
    daemon?.once("exit", () => reject(new Error(`The daemon stopped. ${out}`)));
  });
});

test.beforeAll(async ({ browser }) => {
  page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  await firstRun(page);
});

test.afterAll(async () => {
  await page?.close();
  // The daemon stops first, so it is not writing to the data folder while it is deleted.
  await stopDaemon();
  rmSync(dataDir, { recursive: true, force: true });
});

/** SIGTERM, then waits for the exit. SIGKILL after 10 seconds. */
async function stopDaemon() {
  const proc = daemon;
  daemon = null;
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return;
  const exited = new Promise<void>((done) => proc.once("exit", () => done()));
  proc.kill("SIGTERM");
  const timer = setTimeout(() => proc.kill("SIGKILL"), 10_000);
  await exited;
  clearTimeout(timer);
}

async function shot(name: string) {
  if (!evidence) return;
  mkdirSync(evidence, { recursive: true });
  // Let the dialog's entrance and a colour scheme change finish first.
  await page.waitForTimeout(600);
  await page.screenshot({ path: join(evidence, `${name}.png`) });
}

async function firstRun(page: Page) {
  await page.goto(launchUrl);
  await page.getByTestId("first-run-next").click();
  await page.getByTestId("first-run-next").click();
  await page.getByTestId("first-run-name").fill("Sam");
  await page.getByTestId("first-run-next").click();
  await page.getByTestId("first-run-finish").click();
  await expect(page.getByTestId("app-shell")).toBeVisible();
}

/** The palette's own "Colour scheme" choices. The default look is dark. */
async function setScheme(scheme: "dark" | "light") {
  await page.keyboard.press("Meta+k");
  await expect(page.getByTestId("command-palette")).toBeVisible();
  await page.keyboard.type(`Colour scheme: ${scheme === "dark" ? "Dark" : "Light"}`);
  await page.keyboard.press("Enter");
  await expect(page.locator("html")).toHaveAttribute("data-color-scheme", scheme);
}

async function openGallery() {
  await page.getByTestId("new-bot").click();
  await page.getByRole("button", { name: "Start from a template" }).click();
  await expect(page.getByTestId("template-search")).toBeVisible();
}

test("J19: pick Researcher, create it, and it speaks first", async () => {
  await openGallery();

  // Ten templates, by category.
  await expect(page.locator('[data-testid^="template-row-"]')).toHaveCount(10);
  await page.getByTestId("template-chip-code").click();
  await expect(page.locator('[data-testid^="template-row-"]')).toHaveCount(3);
  await page.getByTestId("template-chip-all").click();

  // Search by name and by summary.
  await page.getByTestId("template-search").fill("research");
  await expect(page.locator('[data-testid^="template-row-"]')).toHaveCount(1);
  await page.getByTestId("template-search").fill("zzzz");
  await expect(page.getByTestId("template-empty")).toContainText("No templates match");
  await page.getByTestId("template-search").fill("");

  await page.getByRole("button", { name: "Add Researcher" }).click();
  await expect(page.getByTestId("template-detail")).toBeVisible();
  await expect(page.getByTestId("template-name")).toHaveValue("Researcher");
  await page.getByTestId("template-create").click();

  // The chat opens with the bot's first message, with no model turn.
  const first = page.getByTestId("bot-message").first();
  await expect(first).toContainText("Hi, I'm Researcher.");
  await expect(first).toContainText("What is the topic?");
  await expect(page.getByTestId("roster-row").filter({ hasText: "Researcher" })).toBeVisible();
});

test("keyboard only: palette, search, Enter, Create", async () => {
  await page.keyboard.press("Meta+k");
  await expect(page.getByTestId("command-palette")).toBeVisible();
  await page.keyboard.type("start from a templ");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("template-search")).toBeFocused();
  await page.keyboard.type("writer");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("template-name")).toHaveValue("Writer");
  await page.getByTestId("template-create").focus();
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("bot-message").first()).toContainText("Hi, I'm Writer.");
});

test("evidence: gallery, detail, and three first messages, dark and light", async () => {
  test.skip(evidence === null, "Set T17_EVIDENCE_DIR to save the screenshots.");
  for (const scheme of ["dark", "light"] as const) {
    await setScheme(scheme);
    await openGallery();
    await shot(`gallery-${scheme}`);
    await page.getByRole("button", { name: "Add Morning Brief" }).click();
    await expect(page.getByTestId("template-detail")).toBeVisible();
    await shot(`detail-${scheme}`);
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("template-detail")).toHaveCount(0);
    // The create-bot dialog is still open under it.
    await page.keyboard.press("Escape");
  }
  await setScheme("dark");
  for (const name of ["Developer", "Morning Brief", "File Organizer"]) {
    await openGallery();
    await page.getByRole("button", { name: `Add ${name}`, exact: true }).click();
    await page.getByTestId("template-create").click();
    await expect(page.getByTestId("bot-message").first()).toContainText(`Hi, I'm ${name}.`);
    await shot(`first-message-${name.toLowerCase().replace(/ /g, "-")}`);
  }
});

test("evidence: the gallery at phone width", async () => {
  test.skip(evidence === null, "Set T17_EVIDENCE_DIR to save the screenshots.");
  await page.setViewportSize({ width: 390, height: 844 });
  // The roster's New bot button is not on a phone's first screen: use the palette.
  await page.keyboard.press("Meta+k");
  await page.keyboard.type("start from a templ");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("template-search")).toBeVisible();
  await expect(page.locator('[data-testid^="template-row-"]')).toHaveCount(10);
  // One column, and nothing wider than the screen.
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await shot("gallery-phone-dark");
  await page.getByRole("button", { name: "Add Repo Watcher" }).click();
  await expect(page.getByTestId("template-detail")).toBeVisible();
  await shot("detail-phone-dark");
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1280, height: 860 });
});

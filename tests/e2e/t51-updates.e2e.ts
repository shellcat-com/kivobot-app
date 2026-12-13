import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { Locator, Page } from "@playwright/test";
import {
  composer,
  createBot,
  finishFirstRun,
  isNarrow,
  openBot,
  openSettings,
  send,
} from "./support/app";
import { expect, test } from "./support/fixtures";

// T51 (M2): one-click updates for the agent programs, with the fake runner. Three fake
// programs live in a temporary folder, "installed with npm": OpenCode, Gemini CLI, and Qwen
// Code. Each is the scripted ACP agent; `--version` prints the version the fake runner wrote
// after an update. No real program is updated and no update command runs: the fake runner
// (KIVOBOT_FAKE_UPDATES=1) starts no process. Screenshots go to .artifacts/t51/.

const ROOT = resolve(import.meta.dirname, "../..");
const SHOTS = resolve(ROOT, ".artifacts/t51");
const FAKE_AGENT = join(ROOT, "packages/engine-acp/src/testing/fake-agent.ts");

const PROGRAMS = [
  { id: "opencode", bin: "opencode", pkg: "opencode-ai", label: "OpenCode" },
  { id: "gemini", bin: "gemini", pkg: "@google/gemini-cli", label: "Gemini CLI" },
  { id: "qwen", bin: "qwen", pkg: "@qwen-code/qwen-code", label: "Qwen Code" },
] as const;

let root = "";
let fakeDir = "";
const saved: Record<string, string | undefined> = {};

function setEnv(values: Record<string, string>): void {
  for (const [name, value] of Object.entries(values)) {
    if (!(name in saved)) saved[name] = process.env[name];
    process.env[name] = value;
  }
}

test.beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "kivobot-e2e-t51-"));
  fakeDir = join(root, "fake");
  const bin = join(root, "bin");
  mkdirSync(fakeDir, { recursive: true });
  mkdirSync(bin, { recursive: true });
  const bun = execFileSync("/bin/sh", ["-c", "command -v bun"]).toString().trim();
  for (const p of PROGRAMS) {
    // The real file sits in npm's global folder, so KivoBot reads the method as npm.
    const file = join(root, "lib", "node_modules", p.pkg, "bin", p.bin);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(
      file,
      [
        "#!/bin/sh",
        `if [ "$1" = "--version" ]; then cat "${fakeDir}/${p.id}.version" 2>/dev/null || echo 1.19.5; exit 0; fi`,
        `exec "${bun}" "${FAKE_AGENT}" "$@"`,
        "",
      ].join("\n"),
    );
    chmodSync(file, 0o755);
    // npm writes the package's name beside it. KivoBot reads it before it trusts the method.
    writeFileSync(
      join(root, "lib", "node_modules", p.pkg, "package.json"),
      JSON.stringify({ name: p.pkg, version: "1.19.5" }),
    );
    symlinkSync(file, join(bin, p.bin));
  }
  // KivoBot finds npm on the PATH. The fake runner stands in for it, so it never runs.
  writeFileSync(join(bin, "npm"), "#!/bin/sh\necho 'not for tests' >&2\nexit 1\n");
  chmodSync(join(bin, "npm"), 0o755);
  setEnv({
    KIVOBOT_DEV_CATALOG: PROGRAMS.map((p) => p.id).join(","),
    KIVOBOT_ENGINE_PATH: `${bin}:/usr/bin:/bin:/usr/sbin:/sbin`,
    KIVOBOT_FAKE_LATEST: "1.20.0",
    KIVOBOT_FAKE_UPDATES: "1",
    KIVOBOT_FAKE_UPDATES_DIR: fakeDir,
    KIVOBOT_FAKE_UPDATES_MS: "350",
  });
});

test.afterEach(() => {
  // Each test starts with every program at 1.19.5 and every plan at ok.
  for (const file of readdirSync(fakeDir)) rmSync(join(fakeDir, file), { force: true });
});

test.afterAll(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(root, { recursive: true, force: true });
});

function plan(id: string, what: "ok" | "fail" | "admin" | "slow"): void {
  writeFileSync(join(fakeDir, `${id}.plan`), `${what}\n`);
}

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  await page.waitForTimeout(300);
  await page.screenshot({ path: join(SHOTS, `${name}.png`), animations: "disabled" });
}

/** Picks the light or dark look in Your menu → Theme. */
async function useScheme(page: Page, scheme: "light" | "dark"): Promise<void> {
  await page.getByTestId("your-menu").filter({ visible: true }).first().click();
  await page.getByRole("menuitem", { name: "Theme" }).click();
  await page.getByRole("menuitemradio", { name: scheme === "light" ? "Light" : "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", scheme);
  await page.keyboard.press("Escape");
}

function updatesDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: "Updates" });
}

function row(scope: Page | Locator, id: string): Locator {
  return scope.locator(`[data-testid="update-row"][data-row-id="${id}"]`);
}

/** Waits until the providers were checked and the dot is up. */
async function waitForUpdates(page: Page): Promise<void> {
  await expect(page.getByTestId("updates-dot").filter({ visible: true })).toBeVisible({
    timeout: 45_000,
  });
}

/** Opens Settings. On a phone the chat covers the roster and its tabs, so go back first. */
async function showSettings(page: Page): Promise<void> {
  if (isNarrow(page)) {
    const back = page.getByRole("button", { name: "Back to your bots" });
    if (await back.isVisible()) await back.click();
  }
  await openSettings(page);
}

async function openFromMenu(page: Page): Promise<Locator> {
  await page.getByTestId("your-menu").filter({ visible: true }).first().click();
  await page.getByTestId("menu-updates").click();
  const dialog = updatesDialog(page);
  await expect(dialog).toBeVisible();
  return dialog;
}

test("the dot, Update all in order, then everything is up to date", async ({ page, daemon }) => {
  test.setTimeout(150_000);
  await finishFirstRun(page, daemon);
  await waitForUpdates(page);

  // The dot has words: the avatar's name and the menu item both say so.
  const avatar = page.getByTestId("your-menu").filter({ visible: true }).first();
  await expect(avatar).toHaveAccessibleName(/Updates available/);
  await avatar.click();
  await expect(page.getByTestId("menu-updates")).toHaveText("Updates (3)");
  await shot(page, "menu-dot");
  await page.getByTestId("menu-updates").click();
  const dialog = updatesDialog(page);
  await expect(dialog).toBeVisible();

  // KivoBot first, then each program in the Providers order.
  const ids = await dialog
    .getByTestId("update-row")
    .evaluateAll((rows) => rows.map((r) => r.getAttribute("data-row-id")));
  expect(ids).toEqual(["kivobot", "opencode", "gemini", "qwen"]);
  await expect(row(dialog, "kivobot")).toContainText("Updates for KivoBot come with the Mac app.");
  await expect(row(dialog, "opencode")).toContainText("1.19.5 → 1.20.0");
  await expect(row(dialog, "opencode")).toContainText("Installed with npm");
  await expect(dialog.getByTestId("updates-update-all")).toHaveText("Update all (3)");
  await shot(page, "dialog-dark");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await useScheme(page, "light");
  await openFromMenu(page);
  await shot(page, "dialog-light");
  await page.keyboard.press("Escape");
  await useScheme(page, "dark");
  await openFromMenu(page);

  // Update all: one after another, in the dialog's order, with live lines.
  await dialog.getByTestId("updates-update-all").click();
  await expect(row(dialog, "opencode")).toHaveAttribute("data-status", "running");
  await expect(row(dialog, "gemini")).toHaveAttribute("data-status", "waiting");
  await expect(row(dialog, "gemini").getByTestId("update-button")).toHaveText("Waiting");
  await expect(row(dialog, "opencode").getByTestId("update-output")).toContainText(
    "Downloading 1.20.0",
  );
  await expect(row(dialog, "gemini")).toHaveAttribute("data-status", "running", {
    timeout: 20_000,
  });
  await expect(row(dialog, "opencode")).toHaveAttribute("data-status", "done");
  for (const p of PROGRAMS) {
    await expect(row(dialog, p.id)).toHaveAttribute("data-status", "done", { timeout: 30_000 });
    // After the refresh, each row shows the version the program now reports.
    await expect(row(dialog, p.id).getByTestId("update-versions")).toContainText("1.20.0");
    await expect(row(dialog, p.id).getByTestId("update-message")).toHaveText("Updated to 1.20.0");
  }
  await expect(dialog.getByTestId("updates-all-current")).toHaveText("Everything is up to date.");
  await expect(dialog.getByTestId("updates-update-all")).toHaveAttribute("aria-disabled", "true");
  await shot(page, "up-to-date");

  // The dot goes once nothing has an update.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("updates-dot")).toHaveCount(0);
});

test("one update with its output, a failure, needs admin, and cancel", async ({ page, daemon }) => {
  test.setTimeout(150_000);
  await finishFirstRun(page, daemon);
  await waitForUpdates(page);
  const dialog = await openFromMenu(page);

  // One update: the row opens its output while it runs.
  await row(dialog, "opencode").getByRole("button", { name: "Update OpenCode" }).click();
  await expect(row(dialog, "opencode")).toHaveAttribute("data-status", "running");
  await expect(row(dialog, "opencode").getByTestId("update-output")).toContainText(
    "Reading the package list",
  );
  await expect(row(dialog, "opencode").getByTestId("update-button")).toHaveText("Updating");
  await shot(page, "running-output");
  await expect(row(dialog, "opencode")).toHaveAttribute("data-status", "done", { timeout: 20_000 });
  await expect(row(dialog, "opencode").getByTestId("update-button")).toHaveText("Updated");
  // Show all output reads the full log from the daemon.
  await row(dialog, "opencode").getByTestId("update-show-all").click();
  await expect(row(dialog, "opencode").getByTestId("update-output")).toContainText("$ ");
  await expect(row(dialog, "opencode").getByTestId("update-output")).toContainText("Exit code 0.");

  // A failure: one line on what failed, Try again, and the output.
  plan("gemini", "fail");
  await row(dialog, "gemini").getByRole("button", { name: "Update Gemini CLI" }).click();
  await expect(row(dialog, "gemini")).toHaveAttribute("data-status", "failed", { timeout: 20_000 });
  await expect(row(dialog, "gemini").getByTestId("update-message")).toHaveText(
    "The update failed: error: the download stopped",
  );
  await expect(row(dialog, "gemini").getByTestId("update-button")).toHaveText("Try again");
  await shot(page, "failed");

  // Needs an administrator: the command to run in Terminal, with Copy. No retry with sudo.
  plan("gemini", "admin");
  await row(dialog, "gemini").getByRole("button", { name: "Update Gemini CLI" }).click();
  await expect(row(dialog, "gemini")).toHaveAttribute("data-status", "needs_admin", {
    timeout: 20_000,
  });
  await expect(row(dialog, "gemini")).toContainText(
    "needs an administrator. Run this in Terminal:",
  );
  await expect(row(dialog, "gemini")).toContainText("npm install -g @google/gemini-cli@latest");
  await expect(row(dialog, "gemini").getByTestId("update-button")).toHaveCount(0);
  await expect(row(dialog, "gemini").getByTestId("update-output")).toContainText("EACCES");
  await shot(page, "needs-admin");

  // Cancel stops the running one.
  plan("qwen", "slow");
  await row(dialog, "qwen").getByRole("button", { name: "Update Qwen Code" }).click();
  await expect(row(dialog, "qwen").getByTestId("update-output")).toContainText("Working, step 2");
  await dialog.getByTestId("updates-cancel").click();
  await expect(row(dialog, "qwen")).toHaveAttribute("data-status", "cancelled", {
    timeout: 15_000,
  });
  await expect(row(dialog, "qwen").getByTestId("update-button")).toHaveText("Try again");
  await expect(dialog.getByTestId("updates-cancel")).toHaveCount(0);
});

test.describe("bots that are working", () => {
  test.beforeAll(() => {
    // Every prompt to the fake programs thinks for a minute, so a run stays working.
    setEnv({ FAKE_ACP_SCENARIO: "slow" });
  });
  test.afterAll(() => {
    process.env.FAKE_ACP_SCENARIO = saved.FAKE_ACP_SCENARIO;
    if (saved.FAKE_ACP_SCENARIO === undefined) delete process.env.FAKE_ACP_SCENARIO;
  });

  test("Update when they finish waits, holds a new run, then both go on", async ({
    page,
    daemon,
  }) => {
    test.setTimeout(150_000);
    await finishFirstRun(page, daemon);
    await waitForUpdates(page);
    await createBot(page, { name: "Busy", runsOn: "OpenCode" });
    await createBot(page, { name: "Idle", runsOn: "OpenCode" });
    await openBot(page, "Busy");
    await send(page, "Busy", "work on this");
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible({ timeout: 20_000 });

    // From the provider's Update button: the dialog opens at that row.
    await openSettings(page);
    const settings = page.getByRole("dialog", { name: /^Settings/ });
    await settings.getByTestId("settings-nav-providers").click();
    await settings
      .locator('[data-testid="provider-row"][data-connection-id="opencode"]')
      .getByRole("button")
      .first()
      .click();
    await settings.getByTestId("provider-update").click();
    const dialog = updatesDialog(page);
    await expect(dialog).toBeVisible();
    await expect(row(dialog, "opencode")).toHaveAttribute("data-focus", "true");
    await row(dialog, "opencode").getByRole("button", { name: "Update OpenCode" }).click();

    const working = dialog.getByTestId("updates-working");
    await expect(working).toHaveText(/1 bot is working\. New runs wait until updates finish\./);
    await expect(working.getByRole("button", { name: "Update when they finish" })).toBeFocused();
    await expect(working.getByRole("button", { name: "Stop them and update" })).toBeVisible();
    await shot(page, "waiting-bots");
    await working.getByRole("button", { name: "Update when they finish" }).click();
    await expect(working).toHaveCount(0);
    await expect(row(dialog, "opencode")).toHaveAttribute("data-status", "waiting");
    await expect(row(dialog, "opencode")).toContainText("Waiting for 1 bot to finish.");

    // A new message on OpenCode waits, and says why.
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(settings).toBeHidden();
    await openBot(page, "Idle");
    await send(page, "Idle", "hello");
    await expect(
      page.getByText("Waiting for the OpenCode update to finish.").first(),
    ).toBeVisible();
    await page.waitForTimeout(1_000);
    await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);

    // The working run ends: the update runs, then the held run starts.
    await openBot(page, "Busy");
    await page.getByRole("button", { name: "Stop" }).click();
    await page.getByTestId("your-menu").filter({ visible: true }).first().click();
    await page.getByTestId("menu-updates").click();
    await expect(row(dialog, "opencode")).toHaveAttribute("data-status", "done", {
      timeout: 40_000,
    });
    await page.keyboard.press("Escape");
    await openBot(page, "Idle");
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible({ timeout: 20_000 });
    await expect(composer(page, "Idle")).toBeVisible();
  });
});

test("Settings → Updates, the palette, and the widths @widths", async ({ page, daemon }) => {
  test.setTimeout(120_000);
  await finishFirstRun(page, daemon);
  const width = page.viewportSize()?.width ?? 1440;
  if (!isNarrow(page)) await waitForUpdates(page);

  // "Check for updates" in the palette opens the dialog. It only checks.
  if (!isNarrow(page)) {
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("combobox").fill("Check for updates");
    await page.keyboard.press("Enter");
    const dialog = updatesDialog(page);
    await expect(dialog).toBeVisible();
    await expect(row(dialog, "opencode")).toHaveAttribute("data-status", "available", {
      timeout: 20_000,
    });
    await expect(dialog.getByTestId("updates-checked")).toHaveText(/^Last checked /);
    await shot(page, `w${width}`);
    await page.keyboard.press("Escape");
  }

  // Settings → Updates: the same rows, and the daily check switch, on by default.
  await showSettings(page);
  const settings = page.getByRole("dialog", { name: /^Settings/ });
  await settings.getByTestId("settings-nav-updates").click();
  const pane = settings.getByTestId("updates-pane");
  await expect(pane).toBeVisible();
  await expect(pane).toContainText(
    "KivoBot only checks. It installs nothing until you click Update.",
  );
  await expect(row(pane, "opencode")).toHaveAttribute("data-status", "available", {
    timeout: 45_000,
  });
  const daily = pane.getByRole("switch", { name: "Check for updates every day" });
  await expect(daily).toBeChecked();
  if (width === 1440) await shot(page, "settings-pane");
  await daily.click();
  await expect(daily).not.toBeChecked();
  // The setting is saved: it reads off after the page loads again.
  await page.reload();
  await showSettings(page);
  await settings.getByTestId("settings-nav-updates").click();
  await expect(
    settings
      .getByTestId("updates-pane")
      .getByRole("switch", { name: "Check for updates every day" }),
  ).not.toBeChecked();

  if (isNarrow(page)) {
    // At 390 px the rows stack: name and versions, then the button full width.
    const r = row(settings.getByTestId("updates-pane"), "opencode");
    const rowBox = await r.boundingBox();
    const buttonBox = await r.getByTestId("update-button").boundingBox();
    expect(rowBox && buttonBox).toBeTruthy();
    if (rowBox && buttonBox) expect(buttonBox.width).toBeGreaterThan(rowBox.width * 0.8);
    await shot(page, "w390");
  }
});

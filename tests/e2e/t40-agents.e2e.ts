import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { Locator, Page } from "@playwright/test";
import { finishFirstRun, isNarrow, openSettings } from "./support/app";
import { expect, test } from "./support/fixtures";

// T40 (M2): more agents and setup. A new user with no OpenCode walks "Set up a free model":
// the install command, Check again, OpenCode appears (a fake `opencode` written into the
// daemon's PATH mid-test, the way installing it would), a free model, and new bots start on
// it. Then the provider's version and update command, a variable saved by name only, launch
// arguments that refuse a permission bypass, the new agents in Add provider, and a custom
// agent. Screenshots go to .artifacts/t40/.

const ROOT = resolve(import.meta.dirname, "../..");
const SHOTS = resolve(ROOT, ".artifacts/t40");
const FAKE_AGENT = join(ROOT, "packages/engine-acp/src/testing/fake-agent.ts");
const SECRET = "e2e-secret-value-7c1a9b";

let binDir = "";
const saved: Record<string, string | undefined> = {};

/** Variables the fixture daemon picks up from this process (it copies process.env). */
const DAEMON_ENV: Record<string, () => string> = {
  // Look for OpenCode only, on a PATH that holds nothing until the test "installs" it.
  KIVOBOT_DEV_CATALOG: () => "opencode",
  // The system folders stay: the probe runner needs `ps` to end what a probe left behind.
  KIVOBOT_ENGINE_PATH: () => `${binDir}:/usr/bin:/bin:/usr/sbin:/sbin`,
  // The newest version a registry would report.
  KIVOBOT_FAKE_LATEST: () => "1.20.0",
  // What the fake `opencode --version` prints: the tested version.
  FAKE_ACP_VERSION_TEXT: () => "1.19.5",
};

test.beforeAll(() => {
  binDir = mkdtempSync(join(tmpdir(), "kivobot-e2e-t40-bin-"));
  for (const [name, value] of Object.entries(DAEMON_ENV)) {
    saved[name] = process.env[name];
    process.env[name] = value();
  }
});

test.afterAll(() => {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  rmSync(binDir, { recursive: true, force: true });
});

/** Puts a fake `opencode` on the daemon's PATH: the scripted ACP agent, run with Bun. */
function installFakeOpenCode(): string {
  const bun = execFileSync("/bin/sh", ["-c", "command -v bun"]).toString().trim();
  const path = join(binDir, "opencode");
  writeFileSync(path, `#!/bin/sh\nexec "${bun}" "${FAKE_AGENT}" "$@"\n`);
  chmodSync(path, 0o755);
  return path;
}

function settingsDialog(page: Page): Locator {
  return page.getByRole("dialog", { name: /^Settings/ });
}

/** Opens Settings. On a phone the chat covers the roster and its tabs, so go back first. */
async function showSettings(page: Page): Promise<void> {
  if (isNarrow(page)) {
    const back = page.getByRole("button", { name: "Back to your bots" });
    if (await back.isVisible()) await back.click();
  }
  await openSettings(page);
}

async function openProviders(page: Page): Promise<Locator> {
  const dialog = settingsDialog(page);
  if (!(await dialog.isVisible())) await showSettings(page);
  await expect(dialog).toBeVisible();
  await dialog.getByTestId("settings-nav-providers").click();
  await expect(dialog.getByTestId("providers-pane")).toBeVisible();
  return dialog;
}

async function useScheme(page: Page, scheme: "dark" | "light"): Promise<void> {
  const dialog = settingsDialog(page);
  if (!(await dialog.isVisible())) await showSettings(page);
  await dialog.getByTestId("settings-nav-appearance").click();
  await dialog.getByRole("radio", { name: scheme === "light" ? "Light" : "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", scheme);
}

async function shot(page: Page, name: string): Promise<void> {
  mkdirSync(SHOTS, { recursive: true });
  const width = page.viewportSize()?.width ?? 1440;
  const scheme = (await page.locator("html").getAttribute("data-scheme")) ?? "dark";
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${SHOTS}/${name}-${scheme}-${width}.png` });
}

test("set up a free model, then version, variables, arguments, and more agents", async ({
  page,
  daemon,
}) => {
  test.setTimeout(150_000);
  await finishFirstRun(page, daemon);
  const settings = await openProviders(page);

  // OpenCode is not on this Mac: it sits folded under "Not installed", with the dev Mock C.
  const folded = settings.getByTestId("providers-missing-toggle");
  await expect(folded).toContainText("Not installed (2)");
  await expect(folded).toHaveAttribute("aria-expanded", "false");
  await folded.click();
  await expect(
    settings.locator('[data-testid="provider-row"][data-connection-id="opencode"]'),
  ).toHaveAttribute("data-state", "not_installed");

  // Step 1: the install command to copy. KivoBot runs nothing.
  await settings.getByTestId("providers-free-setup").click();
  const setup = page.getByRole("dialog", { name: "Set up a free model" });
  await expect(setup).toBeVisible();
  await expect(setup).toContainText("npm install -g opencode-ai@1");
  await expect(setup.getByTestId("free-use")).toBeDisabled();
  await setup.getByTestId("free-check-again").click();
  await expect(setup).toContainText("OpenCode is not on this Mac yet");
  await shot(page, "free-setup-install");

  // The user installs it; Check again finds it.
  installFakeOpenCode();
  await setup.getByTestId("free-check-again").click();
  await expect(setup).toContainText("OpenCode 1.19.5 is ready.", { timeout: 30_000 });

  // Step 2: the free models only, the preferred one first and chosen.
  const models = setup.getByTestId("free-model");
  await expect(models).toHaveCount(2, { timeout: 20_000 });
  await expect(models.first()).toContainText("Deepseek V4.1 Flash Free");
  await expect(models.first().getByRole("radio")).toBeChecked();
  await expect(setup).not.toContainText("claude-sonnet");
  await setup.getByRole("radio", { name: /Big Pickle/ }).check();
  await shot(page, "free-setup-model");

  // Step 3: new bots start on it.
  await setup.getByTestId("free-use").click();
  await expect(setup.getByTestId("free-done")).toHaveText(
    "New bots start on OpenCode with Big Pickle.",
  );
  await shot(page, "free-setup-done");
  await setup.getByTestId("free-create-bot").click();
  const create = page.getByRole("dialog", { name: "New bot" });
  await expect(create.getByRole("combobox", { name: "Runs on" })).toHaveText(/OpenCode/);
  await page.keyboard.press("Escape");
  await expect(create).toBeHidden();

  // The OpenCode row: version, newest version, and the update command to copy.
  const providers = await openProviders(page);
  await providers
    .locator('[data-testid="provider-row"][data-connection-id="opencode"]')
    .getByRole("button")
    .first()
    .click();
  const detail = providers.getByTestId("provider-detail");
  const version = detail.getByTestId("provider-version");
  await expect(version).toContainText("Installed: 1.19.5");
  await expect(version).toContainText("Newest: 1.20.0");
  await expect(version.getByTestId("update-available")).toBeVisible();
  // T51: the copy-only command became an Update button that opens the Updates dialog.
  await expect(version.getByTestId("provider-update")).toBeVisible();

  // A variable: saved by name, the value never shown again or written to the log.
  const env = detail.getByTestId("provider-env");
  await env.getByTestId("env-name-input").fill("OPENCODE_E2E_KEY");
  await env.getByTestId("env-value-input").fill(SECRET);
  await env.getByTestId("env-save").click();
  await expect(env.getByTestId("env-name")).toHaveText(/OPENCODE_E2E_KEY.*Saved in Keychain/);
  await expect(env.getByTestId("env-value-input")).toHaveValue("");
  expect(await page.content()).not.toContain(SECRET);
  // A name KivoBot keeps for itself is refused with the reason.
  await env.getByTestId("env-name-input").fill("OPENCODE_PERMISSION");
  await env.getByTestId("env-value-input").fill("{}");
  await env.getByTestId("env-save").click();
  await expect(env.getByRole("alert")).toContainText(
    "OPENCODE_PERMISSION changes how a program loads",
  );

  // Launch arguments: a permission bypass is refused, a plain flag is kept.
  const args = detail.getByTestId("launch-args");
  await args.fill("--yolo");
  await args.press("Enter");
  await expect(providers.getByRole("alert").filter({ hasText: "skips" })).toBeVisible();
  await args.fill("--print-logs");
  await args.press("Enter");
  await expect(args).toHaveValue("--print-logs");
  await shot(page, "provider-detail");

  // Add provider: the new agents, each marked untested, and a custom agent.
  await providers.getByTestId("providers-add").click();
  const add = page.getByRole("dialog", { name: "Add provider" });
  const list = add.getByTestId("add-provider-list");
  for (const name of [
    "Gemini CLI",
    "Goose",
    "Qwen Code",
    "Kimi Code",
    "GitHub Copilot CLI",
    "Kiro CLI",
    "Antigravity CLI",
    "Hermes Agent",
  ]) {
    const item = list.getByRole("listitem").filter({ hasText: name });
    await expect(item).toContainText("Untested");
    await expect(item.getByRole("button", { name: `Add ${name}` })).toBeVisible();
  }
  await shot(page, "add-provider");
  await add.getByTestId("add-custom-agent").click();
  const form = page.getByTestId("custom-agent-form");
  await form.getByTestId("custom-name").fill("Night agent");
  await form.getByTestId("custom-command").fill(join(binDir, "opencode"));
  await form.getByTestId("custom-args").fill("--profile night");
  await shot(page, "custom-agent");
  await form.getByTestId("custom-submit").click();
  await expect(page.getByRole("dialog", { name: "Custom agent" })).toBeHidden();
  const custom = providers.getByTestId("provider-detail");
  await expect(custom).toContainText("Night agent");
  await expect(custom.getByTestId("launch-args")).toHaveValue("--profile night");
  await expect(custom.getByTestId("launch-folder")).toBeVisible();
  await expect(custom.getByTestId("no-mcp-isolation")).toBeVisible();

  // Nothing the daemon wrote holds the value.
  expect(daemon.log).not.toContain(SECRET);
});

test("@widths the free model setup and Providers in light and dark", async ({ page, daemon }) => {
  test.setTimeout(150_000);
  installFakeOpenCode();
  await finishFirstRun(page, daemon);
  for (const scheme of ["dark", "light"] as const) {
    await useScheme(page, scheme);
    const providers = await openProviders(page);
    await expect(
      providers.locator('[data-testid="provider-row"][data-connection-id="opencode"]'),
    ).toHaveAttribute("data-state", "connected", { timeout: 30_000 });
    await providers
      .locator('[data-testid="provider-row"][data-connection-id="opencode"]')
      .getByRole("button")
      .first()
      .click();
    await expect(providers.getByTestId("provider-version")).toContainText("Newest: 1.20.0");
    await shot(page, "providers");
    await providers.getByTestId("providers-free-setup").click();
    const setup = page.getByRole("dialog", { name: "Set up a free model" });
    await expect(setup.getByTestId("free-model")).toHaveCount(2, { timeout: 20_000 });
    await shot(page, "free-setup");
    // Nothing scrolls the page sideways.
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await page.keyboard.press("Escape");
    await expect(setup).toBeHidden();
    if (isNarrow(page)) {
      // On a phone Settings is a sheet: close it so the next scheme opens it again.
      await page.keyboard.press("Escape");
    }
  }
});

import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { chatLog, composer, createBot, send } from "./support/app";

// T33: the model picker above the message box. A provider rail, search, favourites with
// Cmd+1 to Cmd+9, an effort column, the billing line once, and the question for a model of
// another provider: "Switch this bot" (with a summary of the recent chat), "Ask once" (a
// one-off helper), or Cancel, with "Don't ask again" per bot.
// Runs against its own daemon (47430) and Vite (47431), the ports of task T33, with only the
// mock connections (KIVOBOT_DEV=1, KIVOBOT_ENGINES=none). Screenshots go to .artifacts/t33/.

const root = resolve(import.meta.dirname, "..", "..");
const DAEMON_PORT = Number(process.env.T33_DAEMON_PORT ?? 47430);
const VITE_PORT = Number(process.env.T33_VITE_PORT ?? 47431);
const ORIGIN = `http://127.0.0.1:${VITE_PORT}`;
const SHOTS = join(root, ".artifacts/t33");

let daemon: ChildProcess | null = null;
let vite: ChildProcess | null = null;
let dataDir = "";
let launchKey = "";
let page: Page;

test.describe.configure({ mode: "serial" });

function waitFor(proc: ChildProcess, pattern: RegExp, what: string): Promise<RegExpExecArray> {
  return new Promise((resolveMatch, reject) => {
    let out = "";
    const timer = setTimeout(() => reject(new Error(`${what} did not start.\n${out}`)), 30_000);
    const onData = (chunk: Buffer) => {
      out += chunk.toString();
      const match = pattern.exec(out);
      if (match) {
        clearTimeout(timer);
        resolveMatch(match);
      }
    };
    proc.stdout?.on("data", onData);
    proc.stderr?.on("data", onData);
    proc.once("exit", () => reject(new Error(`${what} stopped.\n${out}`)));
  });
}

test.beforeAll(async ({ browser }) => {
  dataDir = mkdtempSync(join(tmpdir(), "kivobot-e2e-t33-"));
  daemon = spawn("bun", ["run", join(root, "apps/daemon/src/main.ts")], {
    cwd: root,
    env: {
      ...process.env,
      KIVOBOT_DEV: "1",
      KIVOBOT_ENGINES: "none",
      KIVOBOT_PORT: String(DAEMON_PORT),
      KIVOBOT_DATA_DIR: dataDir,
      KIVOBOT_WORKSPACE_DIR: join(dataDir, "workspaces"),
      KIVOBOT_DEV_ORIGINS: ORIGIN,
      KIVOBOT_OPEN: "0",
      KIVOBOT_MOCK_DELAY_SCALE: "0.3",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const launch = await waitFor(daemon, /Open (http:\/\/\S+)/, "The daemon");
  launchKey = new URL(launch[1] ?? "").hash.replace(/^#k=/, "");
  vite = spawn("bun", ["x", "vite"], {
    cwd: join(root, "apps/web"),
    env: {
      ...process.env,
      KIVOBOT_VITE_PORT: String(VITE_PORT),
      KIVOBOT_DAEMON_PORT: String(DAEMON_PORT),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  await waitFor(vite, /ready in/, "Vite");

  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`${ORIGIN}/#k=${launchKey}`);
  await page.getByRole("button", { name: "Get started" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Your name").fill("Sam");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Start chatting with Kivo" }).click();
  await expect(composer(page, "Kivo")).toBeVisible();
});

test.afterAll(async () => {
  await page?.close();
  for (const proc of [vite, daemon]) {
    if (proc && proc.exitCode === null) {
      const exited = new Promise((r) => proc.once("exit", r));
      proc.kill("SIGTERM");
      await Promise.race([exited, new Promise((r) => setTimeout(r, 10_000))]);
    }
  }
  rmSync(dataDir, { recursive: true, force: true });
});

/** Picks a colour scheme from the command palette, which works at every width. */
async function setScheme(scheme: "Light" | "Dark") {
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog").filter({ has: page.getByRole("combobox") });
  await expect(palette).toBeVisible();
  await page.keyboard.type(`Colour scheme: ${scheme}`);
  await page.getByRole("option", { name: `Colour scheme: ${scheme}` }).click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", scheme.toLowerCase());
  await expect(palette).toBeHidden();
  await page.waitForTimeout(300);
}

/** Saves a screenshot in dark and in light. `reopen` opens again what the palette closed. */
async function shot(name: string, reopen?: () => Promise<void>) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}-dark.png`), animations: "disabled" });
  if (reopen) {
    await page.keyboard.press("Escape");
    await expect(panel()).toHaveCount(0);
  }
  await setScheme("Light");
  await reopen?.();
  await page.screenshot({ path: join(SHOTS, `${name}-light.png`), animations: "disabled" });
  if (reopen) {
    await page.keyboard.press("Escape");
    await expect(panel()).toHaveCount(0);
  }
  await setScheme("Dark");
  await reopen?.();
}

function trigger(): Locator {
  return page.getByTestId("model-picker");
}

function panel(): Locator {
  return page.getByTestId("model-picker-panel");
}

async function openPicker(): Promise<Locator> {
  await trigger().click();
  await expect(panel()).toBeVisible();
  // The search box takes focus, so typing searches at once.
  await expect(panel().getByTestId("picker-search")).toBeFocused();
  return panel();
}

function row(p: Locator, connection: string, model: string): Locator {
  return p.locator(
    `[data-testid="picker-model"][data-connection="${connection}"][data-model="${model}"]`,
  );
}

function askDialog(): Locator {
  return page.getByRole("dialog").filter({ has: page.getByTestId("picker-ask") });
}

test("the rail, own-model change, effort, and the keyboard", async () => {
  await createBot(page, { name: "Picky", runsOn: "Mock A" });
  const p = await openPicker();

  // Every provider: the bot's own first with "This bot", one not installed greyed with Set up.
  const rail = p.getByTestId("picker-rail");
  const providers = rail.getByTestId("picker-provider");
  await expect(providers).toHaveCount(3);
  await expect(providers.nth(0)).toHaveAttribute("data-connection", "mock-a");
  await expect(providers.nth(0).getByTestId("picker-this-bot")).toHaveText("This bot");
  const notInstalled = rail.locator('[data-connection="mock-c"]');
  await expect(notInstalled).toHaveAttribute("data-ready", "false");
  await expect(notInstalled.getByTestId("picker-set-up")).toBeVisible();

  // The models of the bot's provider, the current one checked, efforts on the right, and the
  // billing line once at the bottom, not on each row.
  await expect(row(p, "mock-a", "mock-a-quick")).toHaveAttribute("aria-current", "true");
  await expect(p.getByTestId("billing-label")).toHaveCount(1);
  await expect(p.getByTestId("billing-label")).toContainText("Runs on this Mac");
  await expect(p.getByText("Plan", { exact: true })).toHaveCount(0);
  await row(p, "mock-a", "mock-a-deep").hover();
  const efforts = p.getByTestId("picker-efforts");
  await expect(efforts.getByTestId("picker-effort")).toHaveCount(3);
  await expect(efforts.locator('[data-effort="medium"]')).toContainText("Default");
  await shot("picker-open", async () => {
    await openPicker();
    await row(panel(), "mock-a", "mock-a-deep").hover();
  });

  // Type to search across providers, arrows to move, Enter to choose.
  await page.keyboard.type("deep");
  await expect(p.getByTestId("picker-model")).toHaveCount(2);
  await expect(p.getByTestId("picker-model").nth(1)).toHaveAttribute("data-connection", "mock-b");
  await page.keyboard.press("ArrowDown");
  await expect(row(p, "mock-a", "mock-a-deep")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(panel()).toHaveCount(0);
  await expect(trigger()).toHaveAccessibleName(/Mock A Deep$/);

  // An effort for the current model, from the effort column.
  await openPicker();
  await efforts.locator('[data-effort="high"]').click();
  await expect(panel()).toHaveCount(0);
  await expect(trigger()).toHaveAccessibleName(/Mock A Deep · High effort$/);

  // A favourite gets a number; Cmd+1 chooses it. The model marked Default saves as default.
  await openPicker();
  await row(panel(), "mock-a", "mock-a-quick").locator("..").getByTestId("picker-star").click();
  const favorite = panel().locator('[data-key="fav:mock-a:mock-a-quick"]');
  await expect(favorite).toBeVisible();
  await expect(favorite.locator("kbd")).toHaveText(/1$/);
  await page.keyboard.press("ControlOrMeta+1");
  await expect(panel()).toHaveCount(0);
  await expect(trigger()).toHaveAccessibleName(/Default model$/);

  // The rail moves with the arrows, and Esc closes.
  await openPicker();
  await panel().locator('[data-rail-item][aria-pressed="true"]').focus();
  await page.keyboard.press("ArrowDown");
  await expect(panel().locator('[data-rail-item][data-connection="mock-b"]')).toBeFocused();
  await expect(row(panel(), "mock-b", "mock-b-quick")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel()).toHaveCount(0);

  // Set up opens Settings at Providers.
  await openPicker();
  await panel().getByTestId("picker-set-up").click();
  const settings = page.getByRole("dialog", { name: /^Settings/ });
  await expect(settings.getByTestId("providers-pane")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
});

test("ask once: the next message goes to a helper on that model, the bot stays put", async () => {
  await createBot(page, { name: "Asker", runsOn: "Mock A" });
  const p = await openPicker();
  await p.locator('[data-rail-item][data-connection="mock-b"]').click();
  await row(p, "mock-b", "mock-b-quick").click();

  const dialog = askDialog();
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Use Mock B Quick with Asker?");
  await expect(dialog.getByRole("button", { name: "Switch this bot" })).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Cancel" }).first()).toBeVisible();
  await shot("ask-dialog", async () => {
    await openPicker();
    await panel().locator('[data-rail-item][data-connection="mock-b"]').click();
    await row(panel(), "mock-b", "mock-b-quick").click();
    await expect(askDialog()).toBeVisible();
  });
  await dialog.getByTestId("picker-ask-once").click();
  await expect(dialog).toBeHidden();

  const chip = page.getByTestId("once-chip");
  await expect(chip).toContainText("Next message goes to Mock B Quick · Mock B, once");
  await expect(composer(page, "Asker")).toBeFocused();
  await send(page, "Asker", "/mock hello Write a haiku");

  const log = chatLog(page, "Asker");
  const helper = log.getByRole("region", { name: /^Helper on Mock B · Mock B Quick/ });
  await expect(helper).toBeVisible();
  await expect(helper.getByTestId("helper-state")).toContainText("Done");
  await expect(helper.getByTestId("helper-result")).toContainText("This is Mock B");
  await expect(chip).toHaveCount(0);
  // The bot stays on Mock A, and its engine never answered.
  await expect(trigger()).toHaveAccessibleName(/Default model$/);
  await expect(log.getByText("This is Mock A")).toHaveCount(0);
  await page.screenshot({ path: join(SHOTS, "ask-once-result-dark.png"), animations: "disabled" });
});

test("switch this bot: the old engine writes a summary, shown as a note", async () => {
  await createBot(page, { name: "Switcher", runsOn: "Mock A" });
  const log = chatLog(page, "Switcher");
  await send(page, "Switcher", "/mock hello Plan my trip to Lisbon");
  await expect(log.getByText(/This is Mock A/)).toBeVisible();
  await expect(page.getByTestId("composer-send")).toBeVisible();

  await openPicker();
  await page.keyboard.type("b deep");
  await page.keyboard.press("Enter");
  await expect(panel()).toHaveCount(0);
  const dialog = askDialog();
  await expect(dialog).toContainText("Use Mock B Deep with Switcher?");
  await dialog.getByTestId("picker-switch").click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });

  await expect(log.locator('[data-note="engine_changed"]').last()).toContainText(
    "Now running on Mock B. Memory carries over",
  );
  const summary = log.locator('[data-note="switch_summary"]');
  await expect(summary).toContainText("Summary for the new session");
  await expect(summary).toContainText("Plan my trip to Lisbon");
  await expect(trigger()).toHaveAccessibleName(/Mock B Deep$/);
  await summary.scrollIntoViewIfNeeded();
  await shot("switch-summary");

  // The next message runs on Mock B.
  await send(page, "Switcher", "/mock hello again");
  await expect(log.getByText(/This is Mock B/)).toBeVisible();
});

test("don't ask again saves the choice for the bot, and Ask each time clears it", async () => {
  await createBot(page, { name: "Keeper", runsOn: "Mock A" });
  let p = await openPicker();
  await p.locator('[data-rail-item][data-connection="mock-b"]').click();
  await row(p, "mock-b", "mock-b-quick").click();
  const dialog = askDialog();
  await dialog.getByTestId("picker-remember").check();
  await dialog.getByTestId("picker-ask-once").click();
  await expect(page.getByTestId("once-chip")).toContainText("Mock B Quick");
  await page.getByTestId("once-chip-remove").click();
  await expect(page.getByTestId("once-chip")).toHaveCount(0);

  // No question this time.
  p = await openPicker();
  await expect(p.getByTestId("picker-footer")).toContainText(
    "Models on other providers answer your next message once.",
  );
  await p.locator('[data-rail-item][data-connection="mock-b"]').click();
  await row(p, "mock-b", "mock-b-deep").click();
  await expect(askDialog()).toHaveCount(0);
  await expect(page.getByTestId("once-chip")).toContainText("Mock B Deep");
  await page.getByTestId("once-chip-remove").click();

  // Ask each time clears it, and the question comes back.
  p = await openPicker();
  await p.getByTestId("picker-reset-choice").click();
  await expect(p.getByTestId("picker-reset-choice")).toHaveCount(0);
  await p.locator('[data-rail-item][data-connection="mock-b"]').click();
  await row(p, "mock-b", "mock-b-quick").click();
  await expect(askDialog()).toBeVisible();
  await askDialog().getByRole("button", { name: "Cancel" }).first().click();
  await expect(askDialog()).toHaveCount(0);
  await expect(trigger()).toHaveAccessibleName(/Default model$/);
});

test("a bottom sheet at 390 px, with reduced motion", async () => {
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(trigger()).toBeVisible();
  await trigger().click();
  const sheet = page.getByTestId("model-picker-sheet");
  await expect(sheet).toBeVisible();
  // Measured once the opening animation (a 98 % scale) has finished.
  await page.waitForTimeout(400);
  const box = await page.getByRole("dialog", { name: "Choose a model" }).boundingBox();
  expect(box?.width).toBe(390);
  expect((box?.y ?? 0) + (box?.height ?? 0)).toBeCloseTo(844, 0);
  await expect(sheet.getByTestId("picker-provider")).toHaveCount(3);
  await shot("sheet-390", async () => {
    await trigger().click();
    await expect(page.getByTestId("model-picker-sheet")).toBeVisible();
  });
  await page.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);

  // Reduced motion: the app's rule cuts every animation to 1 ms, so the sheet is in place at
  // once, with no rise and no fade.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await trigger().click();
  await page.waitForTimeout(50);
  const style = await page.getByRole("dialog", { name: "Choose a model" }).evaluate((el) => {
    const s = getComputedStyle(el);
    return { duration: s.animationDuration, opacity: s.opacity };
  });
  expect(style.duration).toBe("0.001s");
  expect(style.opacity).toBe("1");
  await page.keyboard.press("Escape");
  await page.emulateMedia({ reducedMotion: null });
  await page.setViewportSize({ width: 1440, height: 900 });
});

test("Space presses focused buttons, and Enter while composing does nothing (items 10, 11)", async () => {
  await createBot(page, { name: "Spacey", runsOn: "Mock A" });
  const p = await openPicker();
  // Space on a star toggles the favourite instead of jumping to the search.
  const star = p
    .locator('[data-key="m:mock-a:mock-a-deep"]')
    .locator("..")
    .getByTestId("picker-star");
  await star.focus();
  await page.keyboard.press("Space");
  await expect(star).toHaveAttribute("aria-pressed", "true");
  await expect(p.getByTestId("picker-search")).toHaveValue("");
  await page.keyboard.press("Space");
  await expect(star).toHaveAttribute("aria-pressed", "false");
  // Space on a rail item chooses that provider.
  const railB = p.locator('[data-rail-item][data-connection="mock-b"]');
  await railB.focus();
  await page.keyboard.press("Space");
  await expect(railB).toHaveAttribute("aria-pressed", "true");
  // A letter still goes to the search.
  await page.keyboard.press("d");
  await expect(p.getByTestId("picker-search")).toBeFocused();
  // Enter that ends an IME composition does not choose a model.
  await p.getByTestId("picker-search").evaluate((el) => {
    el.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true }),
    );
  });
  await expect(panel()).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(panel()).toHaveCount(0);
});

test("Cancel forgets the Don't ask again tick (item 12)", async () => {
  await createBot(page, { name: "Canceller", runsOn: "Mock A" });
  const pickB = async () => {
    const p = await openPicker();
    await p.locator('[data-rail-item][data-connection="mock-b"]').click();
    await row(p, "mock-b", "mock-b-quick").click();
    await expect(askDialog()).toBeVisible();
  };
  await pickB();
  await askDialog().getByTestId("picker-remember").check();
  await askDialog().getByRole("button", { name: "Cancel" }).first().click();
  await expect(askDialog()).toHaveCount(0);
  await pickB();
  await expect(askDialog().getByTestId("picker-remember")).not.toBeChecked();
  await askDialog().getByRole("button", { name: "Cancel" }).first().click();
  // Nothing was saved: the footer has no saved choice.
  const p = await openPicker();
  await expect(p.getByTestId("picker-reset-choice")).toHaveCount(0);
  await page.keyboard.press("Escape");
});

test("Ask once keeps @ mentions for the next message to the bot (item 13)", async () => {
  await createBot(page, { name: "Mentioner", runsOn: "Mock A" });
  const p = await openPicker();
  await p.locator('[data-rail-item][data-connection="mock-b"]').click();
  await row(p, "mock-b", "mock-b-quick").click();
  await askDialog().getByTestId("picker-ask-once").click();
  const box = composer(page, "Mentioner");
  await box.pressSequentially("/mock hello Ask @kiv");
  await expect(page.getByTestId("mention-picker")).toBeVisible();
  await box.press("Enter");
  await expect(page.getByTestId("mention-chip")).toHaveText(/@Kivo/);
  await box.press("Enter");
  const log = chatLog(page, "Mentioner");
  await expect(log.getByRole("region", { name: /^Helper on Mock B · Mock B Quick/ })).toBeVisible();
  await expect(page.getByTestId("once-chip")).toHaveCount(0);
  await expect(page.getByTestId("mention-chip")).toHaveText(/@Kivo/);
  await expect(page.getByTestId("composer-info")).toContainText(
    "Your mentions stay for your next message to Mentioner",
  );
});

test("while the bot works, Ask once runs Read only, and Stop ends both (item 2)", async () => {
  await createBot(page, { name: "Busy", runsOn: "Mock A" });
  await send(page, "Busy", "/mock long");
  await expect(page.getByTestId("composer-stop")).toBeVisible();
  const p = await openPicker();
  await p.locator('[data-rail-item][data-connection="mock-b"]').click();
  await row(p, "mock-b", "mock-b-quick").click();
  await askDialog().getByTestId("picker-ask-once").click();
  await send(page, "Busy", "/mock long");
  const log = chatLog(page, "Busy");
  await expect(log.locator('[data-note="helper_read_only"]')).toContainText(
    "answers Read only this time",
  );
  const helper = log.getByRole("region", { name: /^Helper on Mock B · Mock B Quick/ });
  await expect(helper.getByTestId("helper-state")).toContainText(/Working|Starting/);
  await page.getByTestId("composer-stop").click();
  await expect(helper.getByTestId("helper-state")).not.toContainText(/Working|Starting/, {
    timeout: 15_000,
  });
  await expect(page.getByTestId("composer-send")).toBeVisible({ timeout: 15_000 });
  await page.screenshot({
    path: join(SHOTS, "read-only-stopped-dark.png"),
    animations: "disabled",
  });
});

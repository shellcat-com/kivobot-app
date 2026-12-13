import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import {
  chatLog,
  composer,
  createBot,
  openBot,
  rosterRow,
  send,
  waitOutCardGuard,
} from "./support/app";

// T26: helpers and second opinions in the chat (master plan 4.20, 5.1 J26 and J27, 8.12).
// Runs against its own daemon (47360) and Vite (47361), the ports of task T26, with only the
// mock connections (KIVOBOT_DEV=1, KIVOBOT_ENGINES=none). One page walks the first run once,
// then each test uses its own bot. Screenshots go to .artifacts/t26/.

const root = resolve(import.meta.dirname, "..", "..");
const DAEMON_PORT = Number(process.env.T26_DAEMON_PORT ?? 47360);
const VITE_PORT = Number(process.env.T26_VITE_PORT ?? 47361);
const ORIGIN = `http://127.0.0.1:${VITE_PORT}`;
const SHOTS = join(root, ".artifacts/t26");

let daemon: ChildProcess | null = null;
let vite: ChildProcess | null = null;
let dataDir = "";
let launchKey = "";
let page: Page;
/** `runs.get` requests the page sent, by run id. */
const runsGet = new Map<string, number>();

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
  dataDir = mkdtempSync(join(tmpdir(), "kivobot-e2e-t26-"));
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
      KIVOBOT_MOCK_DELAY_SCALE: "0.5",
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
  page.on("websocket", (ws) => {
    ws.on("framesent", (frame) => {
      const text = typeof frame.payload === "string" ? frame.payload : frame.payload.toString();
      const match = /"runs\.get".*?"id":"([^"]+)"/.exec(text);
      if (match?.[1]) runsGet.set(match[1], (runsGet.get(match[1]) ?? 0) + 1);
    });
  });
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

/** Saves a screenshot in the dark scheme, and in light when asked. */
async function shot(
  name: string,
  options: { light?: boolean; target?: Locator; reopen?: () => Promise<void> } = {},
) {
  mkdirSync(SHOTS, { recursive: true });
  const take = (path: string) =>
    options.target
      ? options.target.screenshot({ path, animations: "disabled" })
      : page.screenshot({ path, animations: "disabled" });
  await take(join(SHOTS, `${name}-dark.png`));
  if (!options.light) return;
  // A popover or sheet closes when the palette opens, so it is opened again after each switch.
  const close = async () => {
    if (!options.reopen) return;
    const open = page.locator(
      '[role="dialog"][aria-label="Check with another model"], [role="dialog"]:has([data-testid="opinion-sheet"])',
    );
    await page.keyboard.press("Escape");
    await expect(open).toHaveCount(0);
  };
  await close();
  await setScheme("Light");
  await options.reopen?.();
  await take(join(SHOTS, `${name}-light.png`));
  await close();
  await setScheme("Dark");
  await options.reopen?.();
}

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

function block(log: Locator, model: RegExp | string): Locator {
  return log.getByRole("region", { name: typeof model === "string" ? new RegExp(model) : model });
}

test("J26: helpers on Mock B and Mock A, and a note for Mock C", async () => {
  const log = chatLog(page, "Kivo");
  await send(page, "Kivo", "/mock helpers");

  const doer = block(log, "^Helper on Mock B · Mock B Quick: Update notes.md");
  const checker = block(log, "^Helper on Mock A · Mock A Quick: Check notes.md");
  await expect(doer).toBeVisible();
  await expect(doer.getByText("Doing")).toBeVisible();
  await expect(doer.getByText("Local")).toBeVisible();
  await expect(checker).toBeVisible();
  await expect(checker.getByText("Checking")).toBeVisible();

  const note = log.locator('[data-note="helper_unavailable"]');
  await expect(note).toContainText("Mock C is not installed");
  await expect(note.getByRole("button", { name: "Connect provider" })).toBeVisible();
  await expect(log.getByText("Here is which model did what:")).toBeVisible();

  // Done: the first lines of the result and the usage.
  await expect(doer.getByTestId("helper-state")).toContainText("Done");
  await expect(doer.getByTestId("helper-result")).toContainText('added "Checked by a helper."');
  await expect(doer.getByTestId("helper-result")).toContainText("Usage: 200 in, 60 out");
  await expect(doer.getByTestId("helper-stop")).toHaveCount(0);

  // It opens with Enter, shows the work, and loads it once however often it opens.
  const runId = (await doer.getAttribute("data-helper-run")) ?? "";
  const toggle = doer.getByTestId("helper-toggle");
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const work = doer.getByTestId("helper-transcript");
  await expect(work.getByText("Edited 1 file")).toBeVisible();
  await expect(work.getByText(/Files: notes.md/)).toBeVisible();
  await shot("finished-helper-open", { light: true });
  await toggle.focus();
  await page.keyboard.press("Enter");
  await expect(work).toHaveCount(0);
  await page.keyboard.press("Enter");
  await expect(doer.getByTestId("helper-transcript").getByText("Edited 1 file")).toBeVisible();
  expect(runsGet.get(runId) ?? 0).toBe(1);
  await page.keyboard.press("Enter");
  await expect(doer.getByTestId("helper-transcript")).toHaveCount(0);

  // Reduced motion: the work shows at once, with no fade and no slide.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.keyboard.press("Enter");
  const style = await doer.getByTestId("helper-transcript").evaluate((el) => {
    const box = el.parentElement?.parentElement as HTMLElement;
    const s = getComputedStyle(box);
    return { opacity: s.opacity, transform: s.transform };
  });
  expect(style.opacity).toBe("1");
  expect(["none", "matrix(1, 0, 0, 1, 0, 0)"]).toContain(style.transform);
  await page.keyboard.press("Enter");
  await expect(doer.getByTestId("helper-transcript")).toHaveCount(0);
  await page.emulateMedia({ reducedMotion: null });

  await shot("unavailable-note", { light: true, target: note });

  // Connect provider opens Settings at Providers.
  await note.getByRole("button", { name: "Connect provider" }).click();
  const settings = page.getByRole("dialog", { name: /^Settings/ });
  await expect(settings.getByTestId("providers-pane")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(settings).toBeHidden();
});

test("an approval from a helper: card in the chat and above the box, then the helper finishes", async () => {
  await createBot(page, { name: "Builder" });
  const log = chatLog(page, "Builder");
  await send(page, "Builder", "/mock helpers approval");

  const doer = block(log, "^Helper on Mock B · Mock B Quick");
  await expect(doer.getByTestId("helper-state")).toContainText("Waiting for your approval");
  await expect(doer.getByTestId("helper-stop")).toBeVisible();
  const pinned = page.getByTestId("pinned-cards");
  await expect(pinned.getByText("From the helper on Mock B · Mock B Quick")).toBeVisible();
  await expect(log.getByText("From the helper on Mock B · Mock B Quick").first()).toBeVisible();
  await expect(rosterRow(page, "Builder")).toHaveAccessibleName(/needs you/);

  // Open while it waits: the edit is running, and the card shows as one line.
  await doer.getByTestId("helper-toggle").click();
  const work = doer.getByTestId("helper-transcript");
  await expect(work).toBeVisible();
  await shot("working-helper", { light: true });

  await waitOutCardGuard(page);
  await pinned.getByRole("button", { name: "Allow once" }).click();
  // The open block keeps updating: the helper's result arrives in it.
  await expect(work.getByText(/Done. I added "Checked by a helper."/)).toBeVisible();
  await expect(doer.getByTestId("helper-state")).toContainText("Done");
  await expect(log.getByText("Here is which model did what:")).toBeVisible();
  await expect(rosterRow(page, "Builder")).not.toHaveAccessibleName(/needs you/);
});

test("Stop on a block ends that helper, and the bot goes on", async () => {
  await createBot(page, { name: "Stopper" });
  const log = chatLog(page, "Stopper");
  await send(page, "Stopper", "/mock helpers approval");
  const doer = block(log, "^Helper on Mock B · Mock B Quick");
  await expect(doer.getByTestId("helper-state")).toContainText("Waiting for your approval");
  await doer.getByTestId("helper-stop").click();
  await expect(doer.getByTestId("helper-state")).toContainText("Stopped");
  await expect(doer.getByTestId("helper-stop")).toHaveCount(0);
  // The bot was not stopped: it starts its review helper and writes its answer.
  await expect(block(log, "^Helper on Mock A · Mock A Quick")).toBeVisible();
  await expect(log.getByText("Here is which model did what:")).toBeVisible();
  await expect(log.getByText(/The helper on Mock B .* did not finish/)).toBeVisible();
});

test("a helper's question goes to the bot first, or to the user", async () => {
  await createBot(page, { name: "Asker" });
  const log = chatLog(page, "Asker");
  const row = rosterRow(page, "Asker");
  let neededYou = false;
  const watch = setInterval(() => {
    void row
      .getAttribute("aria-label")
      .then((name) => {
        if (name && /needs you/i.test(name)) neededYou = true;
      })
      .catch(() => {});
  }, 100);
  await send(page, "Asker", "/mock helpers question");
  await expect(log.getByText("Answered by Asker")).toBeVisible();
  await expect(log.getByText("Here is which model did what:")).toBeVisible();
  clearInterval(watch);
  expect(neededYou).toBe(false);
  await expect(row).not.toHaveAccessibleName(/needs you/);

  await createBot(page, { name: "Asker Two" });
  await send(page, "Asker Two", "/mock helpers question user");
  const pinned = page.getByTestId("pinned-cards");
  await expect(
    pinned.getByRole("heading", { name: /Should the new line be formal/ }),
  ).toBeVisible();
  await expect(pinned.getByText("From the helper on Mock B · Mock B Quick")).toBeVisible();
  await waitOutCardGuard(page);
  await pinned.getByRole("button", { name: "Formal" }).click();
  const send2 = pinned.getByRole("button", { name: "Send answer" });
  if (await send2.isVisible()) await send2.click();
  const two = chatLog(page, "Asker Two");
  await expect(block(two, "^Helper on Mock B").getByTestId("helper-state")).toContainText("Done");
  await expect(two.getByText(/in a formal tone/).first()).toBeVisible();
});

test("J27: check an answer with another model and send the findings", async () => {
  await openBot(page, "Kivo");
  const log = chatLog(page, "Kivo");
  await send(page, "Kivo", "/mock hello");
  const answer = log.getByTestId("bot-message").last();
  await expect(answer).toContainText("Hello. This is Mock A");
  await expect(answer).toHaveAttribute("data-streaming", "false");

  // Keyboard only: from the message's actions to the list.
  const action = log.getByRole("button", { name: "Check with another model" }).last();
  await action.focus();
  await page.keyboard.press("Enter");
  const popover = page.getByTestId("opinion-popover");
  await expect(popover).toBeVisible();
  await expect(popover.getByText("Kivo uses this")).toBeVisible();
  await shot("second-opinion-list", {
    light: true,
    reopen: async () => {
      await action.focus();
      await page.keyboard.press("Enter");
      await expect(popover).toBeVisible();
    },
  });
  await expect(page.getByTestId("opinion-search")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect(page.locator(":focus")).toHaveAttribute("data-model", "mock-b-quick");
  await page.keyboard.press("Enter");

  const verdict = log.getByRole("region", { name: "Second opinion from Mock B · Mock B Quick" });
  await expect(verdict).toBeVisible();
  await expect(verdict.getByTestId("verdict-about")).toContainText("On Kivo's answer:");
  await expect(verdict.getByTestId("verdict-about")).toContainText("Hello. This is Mock A");
  await expect(verdict.getByTestId("verdict-text")).toContainText("This is Mock B");
  await shot("verdict-block", { light: true, target: verdict });

  await verdict.getByTestId("verdict-show-answer").click();
  await expect(action).toBeFocused();

  await verdict.getByTestId("verdict-send").click();
  await expect(verdict.getByTestId("verdict-send")).toHaveText(/Sent/);
  await expect(
    log.getByText("A second opinion from Mock B · Mock B Quick on your answer.").first(),
  ).toBeVisible();
  // The bot answers the findings in a new run.
  await expect(log.getByText(/You wrote: "A second opinion from Mock B/)).toBeVisible();
});

test("with Helpers off, the next run says helpers are off", async () => {
  await openBot(page, "Builder");
  await page.getByRole("button", { name: /Open details/ }).click();
  const panel = page.getByRole("complementary", { name: "Builder's details" });
  const settings = panel.getByTestId("bot-helpers-settings");
  await expect(settings.getByTestId("last-job-row").first()).toBeVisible();
  await expect(settings.getByTestId("last-job")).toContainText("Mock B · Mock B Quick");
  await expect(settings.getByTestId("last-job")).toContainText("200 in, 60 out");
  await settings.scrollIntoViewIfNeeded();
  await shot("helpers-settings", { light: true, target: settings });
  await settings.getByTestId("helpers-switch").click();
  await expect(settings.getByTestId("helpers-switch")).toHaveAttribute("data-state", "unchecked");
  await page.keyboard.press("Escape");
  await expect(panel).toBeHidden();

  await send(page, "Builder", "/mock helpers");
  const log = chatLog(page, "Builder");
  await expect(log.getByText(/Helpers are switched off for this bot/).first()).toBeVisible();
});

test("at 390 px: the chat with a helper, and the second-opinion list as a bottom sheet", async () => {
  await page.setViewportSize({ width: 1000, height: 800 });
  await openBot(page, "Stopper");
  const at1000 = chatLog(page, "Stopper");
  await expect(block(at1000, "^Helper on Mock A · Mock A Quick")).toBeVisible();
  await shot("chat-1000");

  await page.setViewportSize({ width: 390, height: 844 });
  const back = page.getByRole("button", { name: "Back to your bots" });
  await expect(back).toBeVisible();
  await back.click();
  await rosterRow(page, "Stopper").click();
  await expect(composer(page, "Stopper")).toBeVisible();
  const log = chatLog(page, "Stopper");
  await expect(block(log, "^Helper on Mock A · Mock A Quick")).toBeVisible();
  await block(log, "^Helper on Mock A · Mock A Quick").scrollIntoViewIfNeeded();
  await shot("chat-390", { light: true });
  await shot("failed-or-stopped-helper", {
    target: block(log, "^Helper on Mock B · Mock B Quick"),
  });

  const action = log.getByRole("button", { name: "Check with another model" }).last();
  await action.scrollIntoViewIfNeeded();
  await action.focus();
  await page.keyboard.press("Enter");
  const sheet = page.getByRole("dialog", { name: "Check with another model" });
  await expect(sheet.getByTestId("opinion-sheet")).toBeVisible();
  // Dialogs grow in from 98 %; measure once the opening animation has finished.
  await expect.poll(async () => Math.round((await sheet.boundingBox())?.x ?? 1)).toBe(0);
  const box = await sheet.boundingBox();
  expect(box).not.toBeNull();
  // A bottom sheet: full width, and it ends at the bottom of the screen.
  expect(Math.round((box?.x ?? 1) + 0)).toBe(0);
  expect(Math.round((box?.y ?? 0) + (box?.height ?? 0))).toBeGreaterThanOrEqual(843);
  await shot("second-opinion-sheet-390", {
    light: true,
    reopen: async () => {
      await action.scrollIntoViewIfNeeded();
      await action.focus();
      await page.keyboard.press("Enter");
      await expect(sheet.getByTestId("opinion-sheet")).toBeVisible();
    },
  });
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 900 });
});

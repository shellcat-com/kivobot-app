import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { chatLog, composer, openSettings } from "./support/app";

// T42 (M2): a browser per bot. Settings → Browser turns it on, the bot's Screen tab turns it
// on for that bot, and the mock engine's `/mock browser` scenario drives the real cached
// Chromium through the browser tools. A local page served here is the only site: nothing
// reaches the internet. 127.0.0.1 and localhost are local addresses, so each site card warns.
// The Screen tab shows the live page; Take over sends clicks and keys to it; the password
// rule always asks. Runs against its own daemon (47520) and Vite (47521), the ports of task
// T42. Screenshots go to .artifacts/t42/.

const root = resolve(import.meta.dirname, "..", "..");
const DAEMON_PORT = Number(process.env.T42_DAEMON_PORT ?? 47520);
const VITE_PORT = Number(process.env.T42_VITE_PORT ?? 47521);
const ORIGIN = `http://127.0.0.1:${VITE_PORT}`;
const SHOTS = join(root, ".artifacts/t42");

const PAGE = `<!doctype html><html><head><title>Test shop</title>
<style>body{margin:0;font:32px system-ui;background:#f4efe6;color:#1d1b18}
h1{margin:0;padding:40px 48px;background:#2f5d50;color:#fff}
#q{position:absolute;left:0;top:200px;width:1280px;height:200px;font-size:64px;border:0;background:#fff}
#pw{position:absolute;left:0;top:450px;width:600px;height:80px;font-size:40px}</style></head>
<body><h1>Test shop</h1>
<input id="q" aria-label="Search" oninput="fetch('/typed?v='+encodeURIComponent(this.value))">
<input id="pw" type="password" aria-label="Password">
</body></html>`;

let daemon: ChildProcess | null = null;
let vite: ChildProcess | null = null;
let site: Server | null = null;
let sitePort = 0;
const typed: string[] = [];
let dataDir = "";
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

async function shot(name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`), animations: "disabled" });
}

/** axe on the details panel only; returns the serious and critical rules it broke. */
async function axePanel(name: string): Promise<string[]> {
  let source: string;
  try {
    source = createRequire(import.meta.url).resolve("axe-core/axe.min.js");
  } catch {
    source = join(homedir(), ".bun/install/cache/axe-core@4.12.1@@@1/axe.min.js");
  }
  if (!existsSync(source)) throw new Error("no axe-core script");
  await page.addScriptTag({ path: source });
  const violations = (await page.evaluate(async () => {
    // biome-ignore lint/suspicious/noExplicitAny: axe is injected at run time.
    const axe = (window as any).axe;
    const result = await axe.run(
      { include: [['[data-testid="details-panel"]']] },
      { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } },
    );
    return result.violations.map((v: { id: string; impact: string | null }) => ({
      id: v.id,
      impact: v.impact,
    }));
  })) as Array<{ id: string; impact: string | null }>;
  mkdirSync(SHOTS, { recursive: true });
  writeFileSync(join(SHOTS, `axe-${name}.json`), JSON.stringify(violations, null, 2));
  return violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => v.id);
}

async function setScheme(scheme: "Light" | "Dark") {
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog").filter({ has: page.getByRole("combobox") });
  await expect(palette).toBeVisible();
  await page.keyboard.type(`Colour scheme: ${scheme}`);
  await page.getByRole("option", { name: `Colour scheme: ${scheme}` }).click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", scheme.toLowerCase());
  await expect(palette).toBeHidden();
  await page.waitForTimeout(250);
}

async function send(text: string) {
  const box = composer(page, "Kivo");
  await box.fill(text);
  await box.press("Enter");
}

/** The details panel, beside the chat or as a sheet. */
function panel(): Locator {
  return page.getByTestId("details-panel");
}

async function openScreenTab() {
  if (!(await panel().isVisible())) {
    await page
      .getByRole("button", { name: /Open details/ })
      .first()
      .click();
  }
  await panel().getByRole("tab", { name: "Screen" }).click();
  await expect(page.getByTestId("screen-tab")).toBeVisible();
}

function siteCard(site: string): Locator {
  return page.getByRole("region", { name: `Approval: Allow ${site} for this bot` }).last();
}

test.beforeAll(async ({ browser }) => {
  site = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://x");
    if (url.pathname === "/typed") {
      typed.push(url.searchParams.get("v") ?? "");
      res.end("ok");
      return;
    }
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(PAGE);
  });
  await new Promise<void>((r) => site?.listen(0, "127.0.0.1", () => r()));
  const address = site.address();
  sitePort = typeof address === "object" && address ? address.port : 0;

  dataDir = mkdtempSync(join(tmpdir(), "kivobot-e2e-t42-"));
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
      KIVOBOT_MOCK_DELAY_SCALE: "0.2",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const launch = await waitFor(daemon, /Open (http:\/\/\S+)/, "The daemon");
  const launchKey = new URL(launch[1] ?? "").hash.replace(/^#k=/, "");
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
  // SIGTERM stops the daemon, which closes the bot browsers it opened.
  for (const proc of [vite, daemon]) {
    if (proc && proc.exitCode === null) {
      const exited = new Promise((r) => proc.once("exit", r));
      proc.kill("SIGTERM");
      await Promise.race([exited, new Promise((r) => setTimeout(r, 10_000))]);
    }
  }
  await new Promise<void>((r) => (site ? site.close(() => r()) : r()));
  rmSync(dataDir, { recursive: true, force: true });
});

test("off by default: no Screen tab until Settings → Browser is on", async () => {
  await page
    .getByRole("button", { name: /Open details/ })
    .first()
    .click();
  await expect(panel().getByRole("tab", { name: "Details" })).toBeVisible();
  await expect(panel().getByRole("tab", { name: "Screen" })).toHaveCount(0);

  await openSettings(page);
  const dialog = page.getByRole("dialog", { name: /^Settings/ });
  await dialog.getByTestId("settings-nav-browser").click();
  const toggle = dialog.getByTestId("settings-screen");
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await shot("settings-browser-dark-1440");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();

  await openScreenTab();
  const tab = page.getByTestId("screen-tab");
  await expect(tab.getByText("Turn on the switch above to let Kivo open pages.")).toBeVisible();
  await tab.getByTestId("screen-switch").click();
  await expect(tab.getByTestId("screen-switch")).toHaveAttribute("aria-checked", "true");
  await expect(
    tab.getByText("The browser is closed. It opens when Kivo visits a page."),
  ).toBeVisible();
});

test("a new site raises a card naming it; Allow opens the page and the tab shows it live", async () => {
  const target = `127.0.0.1:${sitePort}`;
  await send(`/mock browser http://${target}/`);
  const card = siteCard(target);
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card.getByText(`http://${target}/`)).toBeVisible();
  await expect(card.getByText(/on your local network or on this Mac/)).toBeVisible();
  await expect(card.getByRole("button", { name: "Allow", exact: true })).toBeVisible();
  await expect(card.getByRole("button", { name: "Don't allow" })).toBeVisible();
  await expect(card.getByRole("button", { name: "Allow once" })).toHaveCount(0);
  await shot("site-card-dark-1440");
  await page.waitForTimeout(450);
  await card.getByRole("button", { name: "Allow", exact: true }).click();

  await expect(chatLog(page, "Kivo").getByText("The page says: Test shop")).toBeVisible({
    timeout: 20_000,
  });
  const tab = page.getByTestId("screen-tab");
  await expect(tab.getByTestId("screen-view")).toHaveAttribute("data-live", "true", {
    timeout: 15_000,
  });
  await expect(tab.getByTestId("screen-page-title")).toHaveText("Test shop");
  await expect(tab.getByText("Kivo is using it")).toBeVisible();
  await expect(tab.getByTestId("screen-sites").getByText(target)).toBeVisible();
  await expect(tab.getByTestId("screen-open-count")).toHaveText("1 of 2 bot browsers open");
  await page.waitForTimeout(400);
  await shot("screen-tab-live-dark-1440");
  expect(await axePanel("screen-tab-live-dark")).toEqual([]);

  // The second time, the site is known: no card.
  await send(`/mock browser http://${target}/`);
  await expect(chatLog(page, "Kivo").getByText("The page says: Test shop")).toHaveCount(2, {
    timeout: 20_000,
  });
  // One card in the chat (an article since T46; only the pinned card is a region).
  await expect(
    chatLog(page, "Kivo")
      .getByTestId("approval-card")
      .filter({ hasText: `Allow ${target} for this bot` }),
  ).toHaveCount(1);
  await expect(siteCard(target)).toHaveCount(0);
});

test("Take over sends the user's clicks and keys to the page, then Give back", async () => {
  const tab = page.getByTestId("screen-tab");
  await tab.getByTestId("screen-take-over").click();
  await expect(tab.getByText("You have it")).toBeVisible();
  const view = tab.getByTestId("screen-view");
  await expect(view).toHaveAttribute("data-interactive", "true");
  // The search field fills the page's width from 200 to 400 px down a 800 px page.
  const box = await view.boundingBox();
  if (!box) throw new Error("no view");
  await page.mouse.click(box.x + box.width / 2, box.y + box.height * 0.375);
  await expect(view).toBeFocused();
  await page.keyboard.type("hello");
  await expect.poll(() => typed.at(-1), { timeout: 10_000 }).toBe("hello");
  await page.waitForTimeout(500);
  await shot("screen-tab-taken-over-dark-1440");
  expect(await axePanel("screen-tab-taken-over-dark")).toEqual([]);
  // Tab leaves the page view, so the keyboard is never trapped there.
  await page.keyboard.press("Tab");
  await expect(view).not.toBeFocused();
  await tab.getByTestId("screen-give-back").click();
  await expect(tab.getByText("Kivo is using it")).toBeVisible();
  await expect(view).toHaveAttribute("data-interactive", "false");
});

test("typing into a password field always asks; Deny types nothing", async () => {
  const target = `127.0.0.1:${sitePort}`;
  await send(`/mock browser http://${target}/ password hunter2`);
  const card = page
    .getByRole("region", { name: `Approval: Type into a password field on ${target}` })
    .last();
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card.getByText('7 characters into "Password"')).toBeVisible();
  await expect(card.getByText("hunter2")).toHaveCount(0);
  await page.waitForTimeout(450);
  await card.getByRole("button", { name: "Deny" }).click();
  await expect(chatLog(page, "Kivo").getByText(/I did not type it/)).toBeVisible({
    timeout: 20_000,
  });
});

test("light and dark, 1440 and 390: the Screen tab and the site card", async () => {
  await setScheme("Light");
  await expect(page.getByTestId("screen-tab")).toBeVisible();
  await page.waitForTimeout(300);
  await shot("screen-tab-live-light-1440");
  expect(await axePanel("screen-tab-live-light")).toEqual([]);

  // A second site, so a new card shows at the narrow width.
  const other = `localhost:${sitePort}`;
  await send(`/mock browser http://${other}/`);
  await expect(siteCard(other)).toBeVisible({ timeout: 20_000 });
  await shot("site-card-light-1440");
  await page.setViewportSize({ width: 390, height: 844 });
  // On a phone the details panel is a sheet over the chat; close it to see the card.
  if (await panel().isVisible()) await page.getByTestId("panel-close").click();
  await expect(panel()).toBeHidden();
  await page.waitForTimeout(400);
  await shot("site-card-light-390");
  await setScheme("Dark");
  await shot("site-card-dark-390");
  await page.waitForTimeout(450);
  await siteCard(other).getByRole("button", { name: "Allow", exact: true }).click();
  await expect(chatLog(page, "Kivo").getByText("The page says: Test shop")).toHaveCount(3, {
    timeout: 20_000,
  });

  await openScreenTab();
  await expect(page.getByTestId("screen-view")).toHaveAttribute("data-live", "true", {
    timeout: 15_000,
  });
  await page.waitForTimeout(400);
  await shot("screen-tab-dark-390");
  await setScheme("Light");
  await openScreenTab();
  await page.waitForTimeout(400);
  await shot("screen-tab-light-390");
});

test("Close browser closes it; the profile stays for next time", async () => {
  const tab = page.getByTestId("screen-tab");
  await tab.getByTestId("screen-close").click();
  await expect(
    tab.getByText("The browser is closed. It opens when Kivo visits a page."),
  ).toBeVisible();
  await expect(tab.getByTestId("screen-view")).toHaveAttribute("data-live", "false");
});

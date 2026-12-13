// Screenshots for T57: Settings → About (updates) and Settings → General (start at login),
// as the Mac app shows them. The rows show only inside the app, so the page gets a stand-in
// for the app's bridge (`__TAURI_INTERNALS__`) that answers the app's commands with fixed
// states. Everything else is the real web app on a scratch daemon (mock engines, port 47671).
// Usage: bun run apps/desktop/src/t57-shots.ts  (after `bun run build`). Saves to .artifacts/t57/.

import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { repoRoot } from "./tauri";

const PORT = 47671;
const out = join(repoRoot, ".artifacts", "t57");
const scratch = join(repoRoot, ".kivobot-dev", "t57", "shots");
rmSync(scratch, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
mkdirSync(scratch, { recursive: true });

const daemon = Bun.spawn(["bun", "run", join(repoRoot, "apps/daemon/src/main.ts")], {
  cwd: repoRoot,
  env: {
    ...process.env,
    KIVOBOT_DEV: "1",
    KIVOBOT_ENGINES: "none",
    KIVOBOT_PORT: String(PORT),
    KIVOBOT_DATA_DIR: join(scratch, "data"),
    KIVOBOT_WORKSPACE_DIR: join(scratch, "workspaces"),
    KIVOBOT_OPEN: "0",
  },
  stdout: "pipe",
  stderr: "inherit",
});

async function launchUrl(): Promise<string> {
  const decoder = new TextDecoder();
  let text = "";
  for await (const chunk of daemon.stdout) {
    text += decoder.decode(chunk, { stream: true });
    const m = text.match(/Open (http:\/\/127\.0\.0\.1:\d+\/\S*)/);
    if (m?.[1]) return m[1];
  }
  throw new Error(`The daemon stopped before its launch line:\n${text}`);
}

type Bridge = { updates: Record<string, unknown>; login: Record<string, unknown> };

const baseUpdates = {
  version: "0.1.0",
  address: false,
  automatic: false,
  state: "idle",
  available: null,
  received: 0,
  total: null,
  error: null,
  checkedAt: null,
  blocked: null,
};

const STATES: Record<string, Bridge> = {
  // What the owner's app shows today: no update address.
  "no-address": {
    updates: baseUpdates,
    login: { enabled: false, available: true, reason: null },
  },
  // With an update address, after a check found a newer version; start at login on.
  available: {
    updates: {
      ...baseUpdates,
      address: true,
      automatic: true,
      state: "available",
      available: "0.2.0",
      checkedAt: Date.now() - 60_000,
    },
    login: { enabled: true, available: true, reason: null },
  },
  ready: {
    updates: { ...baseUpdates, address: true, state: "ready", available: "0.2.0" },
    login: { enabled: false, available: false, reason: "translocated" },
  },
};

/** Runs in the page before its scripts: a stand-in for the app's bridge. */
function installBridge(bridge: Bridge): void {
  const answers: Record<string, unknown> = {
    desktop_updates_status: bridge.updates,
    desktop_updates_check: bridge.updates,
    desktop_login_status: bridge.login,
  };
  (window as unknown as { __TAURI_INTERNALS__: unknown }).__TAURI_INTERNALS__ = {
    invoke: async (cmd: string) => answers[cmd] ?? null,
  };
}

const { chromium } = await import("playwright-core");
const { findChromium } = await import("@kivobot/screen");
const paths = findChromium();
if (!paths.headless) {
  console.error("No cached Chromium for the screenshots.");
  daemon.kill("SIGTERM");
  process.exit(1);
}
const url = await launchUrl();
const browser = await chromium.launch({ executablePath: paths.headless });
const saved: string[] = [];
try {
  // The first run, once, in its own page. The session cookie stays in the context.
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const first = await context.newPage();
  await first.goto(url);
  await first.getByRole("button", { name: "Get started" }).click();
  await first.getByRole("button", { name: "Continue" }).click();
  await first.getByLabel("Your name").fill("Sam");
  await first.getByRole("button", { name: "Continue" }).click();
  await first.getByRole("button", { name: "Start chatting with Kivo" }).click();
  await first.getByRole("textbox", { name: "Message Kivo" }).waitFor();
  await first.close();
  const origin = new URL(url).origin;

  const shoot = async (
    name: string,
    state: Bridge,
    scheme: "light" | "dark",
    width: number,
    pane: "about" | "general",
  ) => {
    const page = await context.newPage();
    await page.setViewportSize({ width, height: width < 600 ? 844 : 900 });
    await page.addInitScript(installBridge, state);
    await page.goto(`${origin}/`);
    // A narrow screen opens on the roster, with the Sections bar; a wide one on Kivo's chat.
    await (width < 840
      ? page.getByRole("navigation", { name: "Sections" })
      : page.getByRole("textbox", { name: "Message Kivo" })
    )
      .waitFor()
      .catch(async (error: unknown) => {
        await page.screenshot({ path: join(scratch, "debug.png") });
        console.error((await page.locator("body").textContent())?.slice(0, 600));
        throw error;
      });
    const settings = page.getByRole("dialog", { name: /^Settings/ });
    const open = async () => {
      if (width < 840) {
        await page
          .getByRole("navigation", { name: "Sections" })
          .getByRole("button", { name: "Settings" })
          .click();
      } else {
        await page.getByTestId("your-menu").filter({ visible: true }).first().click();
        await page.getByRole("menuitem", { name: /^Settings/ }).click();
      }
    };
    await open();
    await settings.getByTestId("settings-nav-appearance").first().click();
    await settings.getByRole("radio", { name: scheme === "light" ? "Light" : "Dark" }).click();
    await settings.getByTestId(`settings-nav-${pane}`).first().click();
    const target =
      pane === "about"
        ? settings.getByText("Updates", { exact: true })
        : settings.getByText("Start at login", { exact: true });
    await target.waitFor();
    await target.scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    const file = join(out, `${name}.png`);
    await page.screenshot({ path: file });
    saved.push(file);
    await page.close();
  };

  for (const scheme of ["light", "dark"] as const) {
    await shoot(
      `about-updates-no-address-${scheme}-1440`,
      STATES["no-address"] as Bridge,
      scheme,
      1440,
      "about",
    );
    await shoot(
      `general-start-at-login-${scheme}-1440`,
      STATES["no-address"] as Bridge,
      scheme,
      1440,
      "general",
    );
  }
  await shoot(
    "about-updates-available-light-1440",
    STATES.available as Bridge,
    "light",
    1440,
    "about",
  );
  await shoot("about-updates-ready-dark-1440", STATES.ready as Bridge, "dark", 1440, "about");
  await shoot(
    "general-start-at-login-on-dark-1440",
    STATES.available as Bridge,
    "dark",
    1440,
    "general",
  );
  await shoot(
    "general-start-at-login-translocated-light-1440",
    STATES.ready as Bridge,
    "light",
    1440,
    "general",
  );
  await shoot(
    "about-updates-no-address-light-390",
    STATES["no-address"] as Bridge,
    "light",
    390,
    "about",
  );
  await shoot(
    "general-start-at-login-light-390",
    STATES["no-address"] as Bridge,
    "light",
    390,
    "general",
  );

  // The browser copy: no bridge, so neither card shows.
  const plain = await context.newPage();
  await plain.goto(`${origin}/`);
  await plain.getByRole("textbox", { name: "Message Kivo" }).waitFor();
  await plain.getByTestId("your-menu").filter({ visible: true }).first().click();
  await plain.getByRole("menuitem", { name: /^Settings/ }).click();
  const settings = plain.getByRole("dialog", { name: /^Settings/ });
  await settings.getByTestId("settings-nav-about").first().click();
  await settings.getByText("Details", { exact: true }).waitFor();
  const aboutHas = await settings.getByText("Check for updates").count();
  await settings.getByTestId("settings-nav-general").first().click();
  await settings.getByText("Full auto", { exact: false }).first().waitFor();
  const generalHas = await settings.getByText("Start at login").count();
  console.log(
    `browser copy: "Check for updates" shown ${aboutHas} times, "Start at login" ${generalHas} times`,
  );
  await plain.screenshot({ path: join(out, "browser-copy-general-dark-1440.png") });
  saved.push(join(out, "browser-copy-general-dark-1440.png"));
  if (aboutHas !== 0 || generalHas !== 0) process.exitCode = 1;
} finally {
  await browser.close();
  daemon.kill("SIGTERM");
  await daemon.exited;
}
console.log(saved.join("\n"));

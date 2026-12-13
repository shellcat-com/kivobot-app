import { existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";
import { DAEMON_PORT, VITE_PORT } from "./tests/e2e/support/ports";

// Browser tests with the mock engine (task T14). Run them with `bun run e2e`, which takes
// the heavy lock. One worker, headless. Each test starts its own daemon on DAEMON_PORT with
// a new temporary data folder. Vite serves the web app on VITE_PORT and passes /auth, /ws,
// and /mcp to the daemon, as `bun run dev` does.
//
// Uses KIVO_CHROMIUM when set, a cached Apple silicon Chromium on macOS when present,
// or Playwright's own installed browser (`bunx playwright install chromium`) on Linux/Windows.
const MAC_CACHED_CHROMIUM =
  process.platform === "darwin" && process.arch === "arm64"
    ? join(
        homedir(),
        "Library/Caches/ms-playwright/chromium_headless_shell-1248",
        "chrome-headless-shell-mac-arm64/chrome-headless-shell",
      )
    : undefined;
const executablePath =
  process.env.KIVO_CHROMIUM ??
  (MAC_CACHED_CHROMIUM && existsSync(MAC_CACHED_CHROMIUM) ? MAC_CACHED_CHROMIUM : undefined);

const out = ".artifacts/t14";

export default defineConfig({
  testDir: "tests/e2e",
  // `.e2e.ts`, so `bun test` (which picks up `.test.ts` and `.spec.ts`) never runs these.
  testMatch: "**/*.e2e.ts",
  globalSetup: "./tests/e2e/support/global-setup.ts",
  outputDir: `${out}/test-results`,
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 10_000 },
  forbidOnly: true,
  reporter: [["list"], ["html", { outputFolder: `${out}/playwright-report`, open: "never" }]],
  use: {
    headless: true,
    baseURL: `http://127.0.0.1:${VITE_PORT}`,
    launchOptions: executablePath ? { executablePath } : {},
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    colorScheme: "dark",
  },
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
    // J1 to J6 again at the two narrower widths of master plan 12.
    { name: "w1000", grep: /@widths/, use: { viewport: { width: 1000, height: 800 } } },
    {
      name: "w390",
      grep: /@widths/,
      use: { viewport: { width: 390, height: 844 }, hasTouch: true },
    },
  ],
  webServer: {
    command: "bun x vite",
    cwd: "apps/web",
    url: `http://127.0.0.1:${VITE_PORT}/`,
    reuseExistingServer: false,
    timeout: 60_000,
    stdout: "ignore",
    stderr: "ignore",
    env: {
      KIVOBOT_VITE_PORT: String(VITE_PORT),
      KIVOBOT_DAEMON_PORT: String(DAEMON_PORT),
    },
  },
});

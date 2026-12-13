// `bun run dev`: starts the daemon and the Vite dev server on this worktree's ports, with
// the mock engine, then opens the browser.
//
// Ports: KIVOBOT_PORT when set. Otherwise a task branch `task/tNN-...` uses 47100 + 10N,
// and anything else uses 47100. Vite uses the daemon port + 1.
// Data: `.kivobot-dev/` in this worktree, never the real data folder.
// Flags: --no-open skips the browser.

import { mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { openUrlCommand } from "../packages/engine-kit/src/platform/index";

const root = resolve(import.meta.dir, "..");
const open = !process.argv.includes("--no-open");

function branchPort(): number {
  const branch = Bun.spawnSync(["git", "branch", "--show-current"], { cwd: root })
    .stdout.toString()
    .trim();
  const task = /^task\/t(\d{2})/.exec(branch);
  return task ? 47100 + 10 * Number(task[1]) : 47100;
}

const daemonPort = process.env.KIVOBOT_PORT ? Number(process.env.KIVOBOT_PORT) : branchPort();
const vitePort = daemonPort + 1;
const dataDir = resolve(process.env.KIVOBOT_DATA_DIR ?? join(root, ".kivobot-dev"));
mkdirSync(dataDir, { recursive: true });
const viteOrigins = [`http://127.0.0.1:${vitePort}`, `http://localhost:${vitePort}`];

const daemon = Bun.spawn(["bun", "run", join(root, "apps/daemon/src/main.ts")], {
  cwd: root,
  env: {
    ...process.env,
    KIVOBOT_DEV: "1",
    KIVOBOT_PORT: String(daemonPort),
    KIVOBOT_DATA_DIR: dataDir,
    KIVOBOT_WORKSPACE_DIR: process.env.KIVOBOT_WORKSPACE_DIR ?? join(dataDir, "workspaces"),
    KIVOBOT_DEV_ORIGINS: viteOrigins.join(","),
    KIVOBOT_OPEN: "0",
  },
  stdout: "pipe",
  stderr: "inherit",
});

// The daemon prints one line with the launch address. Read it, then pass the rest through.
const reader = daemon.stdout.getReader();
const decoder = new TextDecoder();
let firstLines = "";
let launch: URL | null = null;
while (launch === null) {
  const { value, done } = await reader.read();
  if (done) {
    console.error(`dev: the daemon stopped before it was ready.\n${firstLines}`);
    process.exit(1);
  }
  firstLines += decoder.decode(value, { stream: true });
  const match = /Open (http:\/\/\S+)/.exec(firstLines);
  if (match?.[1]) launch = new URL(match[1]);
}
const actualPort = Number(launch.port);
if (actualPort !== daemonPort) {
  console.error(
    `dev: port ${daemonPort} is taken, so the daemon is on ${actualPort}. Stop the other one first.`,
  );
  daemon.kill("SIGTERM");
  process.exit(1);
}
void (async () => {
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    process.stdout.write(value);
  }
})();

const vite = Bun.spawn(["bun", "x", "vite"], {
  cwd: join(root, "apps/web"),
  env: {
    ...process.env,
    KIVOBOT_VITE_PORT: String(vitePort),
    KIVOBOT_DAEMON_PORT: String(daemonPort),
  },
  stdout: "inherit",
  stderr: "inherit",
});

// Wait until Vite answers before opening the page.
const pageUrl = `http://127.0.0.1:${vitePort}/${launch.hash}`;
for (let i = 0; i < 100; i++) {
  try {
    const res = await fetch(`http://127.0.0.1:${vitePort}/`);
    if (res.ok) break;
  } catch {
    // Not up yet.
  }
  await Bun.sleep(100);
}

console.log(`\ndev: daemon on ${daemonPort}, web app on ${vitePort}, data in ${dataDir}`);
// The key in this address works once. Print it so it can be opened by hand with --no-open.
console.log(`dev: open ${pageUrl}\n`);
if (open) {
  // open, rundll32, or xdg-open (T55; Windows and Linux untested).
  try {
    Bun.spawn(openUrlCommand(pageUrl), { stdout: "ignore", stderr: "ignore" });
  } catch {
    // Nothing opens links on this system: the address is printed above.
  }
}

let stopping = false;
async function stop(code: number) {
  if (stopping) return;
  stopping = true;
  vite.kill("SIGTERM");
  daemon.kill("SIGTERM");
  await Promise.all([vite.exited, daemon.exited]);
  process.exit(code);
}
process.on("SIGINT", () => void stop(0));
process.on("SIGTERM", () => void stop(0));
void daemon.exited.then((code) => {
  if (!stopping) {
    console.error(`dev: the daemon exited with code ${code}.`);
    void stop(1);
  }
});
void vite.exited.then((code) => {
  if (!stopping) {
    console.error(`dev: Vite exited with code ${code}.`);
    void stop(1);
  }
});

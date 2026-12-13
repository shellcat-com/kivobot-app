// kivobotd from the command line: `bun run start`. Settings come from the environment:
// KIVOBOT_PORT, KIVOBOT_DATA_DIR, KIVOBOT_DEV, KIVOBOT_DEV_ORIGINS, KIVOBOT_WEB_DIR,
// KIVOBOT_WORKSPACE_DIR, KIVOBOT_MOCK_DELAY_SCALE, and KIVOBOT_OPEN=0 to skip the browser.
//
// `--reuse` (the Mac app, T36): when a daemon already runs on the data folder, print a fresh
// launch link from it on a line "KivoBot is already running. Open <url>" and exit 0.
// KIVOBOT_EXIT_WITH_PARENT=1 and KIVOBOT_PARENT_PID (also the Mac app): stop when the app
// that started it is gone, even if it went while this daemon was still starting (T46).

import { openUrlCommand } from "@kivobot/engine-kit/platform";
import { expectedParent, parentGone, watchParent } from "./parent-watch";

// Read before anything else, so an app killed during start-up is never taken for the parent.
const parent = expectedParent(process.env, process.ppid);
if (parent !== null && parentGone(parent, process.ppid)) process.exit(0);

const { configFromEnv } = await import("./config");
const { DataFolderInUseError } = await import("./data-lock");
const { requestLaunchLink } = await import("./http/launch-link");
const { requestPagesOrigin } = await import("./pages");
const { startDaemon } = await import("./server");

const config = configFromEnv();
const reuse = process.argv.includes("--reuse");

let daemon: Awaited<ReturnType<typeof startDaemon>> | null = null;
let stopping = false;
async function shutdown(reason: string) {
  if (stopping) return;
  stopping = true;
  console.log(`KivoBot is stopping (${reason}).`);
  // Still starting: `start()` below stops it as soon as it is up.
  if (daemon === null) return;
  await daemon.stop();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
if (parent !== null) watchParent(parent, () => void shutdown("the app that started it is gone"));

/** True while the process with this pid runs. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Waits up to `ms` for a process to end. True when it did. */
async function ended(pid: number, ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (!alive(pid)) return true;
    await Bun.sleep(200);
  }
  return !alive(pid);
}

async function start(): Promise<Awaited<ReturnType<typeof startDaemon>>> {
  try {
    return await startDaemon(config, { echoLog: true });
  } catch (error) {
    if (reuse && error instanceof DataFolderInUseError) {
      const url = await requestLaunchLink(config.dataDir, error.pid);
      if (url !== null) {
        // The Mac app reads this line. It does not own that daemon, so it never stops it.
        console.log(`KivoBot is already running. Open ${url}`);
        // And that daemon's pages origin, which the app's window may load in a frame (T50).
        const pages = await requestPagesOrigin(config.dataDir, error.pid);
        if (pages !== null) console.log(`Pages ${pages}`);
        process.exit(0);
      }
      // That daemon refused: it is stopping, as after the app that started it crashed. Once
      // it is gone, this one starts in its place.
      if (await ended(error.pid, 20_000)) return startDaemon(config, { echoLog: true });
    }
    throw error;
  }
}

try {
  daemon = await start();
} catch (error) {
  // A second daemon on the same data folder, or a database from a newer build, lands here.
  console.error(`KivoBot did not start. ${error instanceof Error ? error.message : String(error)}`);
  process.exit(1);
}

if (stopping) {
  // The app went, or a signal came, while this daemon was starting.
  await daemon.stop();
  process.exit(0);
}

// scripts/dev.ts reads this line to find the launch address.
console.log(`KivoBot is running. Open ${daemon.firstLaunchUrl}`);
// The Mac app reads this line too: its window may load this address in a frame (T50).
console.log(`Pages ${daemon.pagesOrigin}`);
if (config.openBrowser && !config.dev) {
  // open on macOS, rundll32 on Windows, xdg-open on Linux (T55; the last two untested).
  try {
    Bun.spawn(openUrlCommand(daemon.firstLaunchUrl), { stdout: "ignore", stderr: "ignore" });
  } catch {
    // No browser opener on this system: the line above has the address.
  }
}

// `bun run desktop:build`: builds the web app, then KivoBot.app for this Mac (Apple silicon,
// unsigned). The root script runs this under the heavy lock. Prints where the app is, how
// long the build took, and how big the app is.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { desktopDir, repoRoot, run, tauriEnv } from "./tauri";

export const APP_PATH = join(
  desktopDir,
  "src-tauri",
  "target",
  "release",
  "bundle",
  "macos",
  "KivoBot.app",
);

const started = performance.now();
const env = tauriEnv();

// The daemon serves apps/web/dist; the app loads it from there.
await run(["bun", "run", "build"], repoRoot);
await run(["bunx", "tauri", "build", "--bundles", "app", "--no-sign"], desktopDir, env);

if (!existsSync(APP_PATH)) {
  console.error(`The build finished but ${APP_PATH} is missing.`);
  process.exit(1);
}
const size = Bun.spawnSync(["du", "-sh", APP_PATH]).stdout.toString().split("\t")[0];
const seconds = ((performance.now() - started) / 1000).toFixed(0);
console.log(`\nKivoBot.app: ${APP_PATH}\nSize: ${size}\nBuild time: ${seconds} s`);
console.log(`Open it with: open "${APP_PATH}"`);

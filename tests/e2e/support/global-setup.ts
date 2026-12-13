import { spawnSync } from "node:child_process";
import { resolve } from "node:path";

// Builds the web app into apps/web/dist before the suite. Most journeys use the Vite dev
// server, but tests/e2e/t17-bot-templates.e2e.ts serves the built app from its own daemon.
// The build takes about a second, so it runs every time and is never stale.
export default function globalSetup(): void {
  const root = resolve(import.meta.dirname, "../../..");
  const build = spawnSync("bun", ["run", "build"], { cwd: root, stdio: "pipe" });
  if (build.status !== 0) {
    throw new Error(`bun run build failed:\n${build.stdout}\n${build.stderr}`);
  }
}

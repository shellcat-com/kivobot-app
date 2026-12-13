// `bun run desktop:dev`: builds the web app, then runs the app from a debug build. The app
// starts its own daemon on the real data folder unless KIVOBOT_DATA_DIR says otherwise.

import { desktopDir, repoRoot, run, tauriEnv } from "./tauri";

const env = tauriEnv();
await run(["bun", "run", "build"], repoRoot);
await run(["bunx", "tauri", "dev", "--no-watch"], desktopDir, env);

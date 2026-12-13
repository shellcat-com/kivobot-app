// `bun run build:eventkit`: builds KivoBot Calendar helper (T44) into <data>/bin now, instead
// of on the first Connect of Calendar or Reminders. KIVOBOT_DATA_DIR picks the data folder,
// as for the daemon. It only builds: it never starts the helper, so macOS asks nothing.

import { join } from "node:path";
import { HelperBuilder } from "@kivobot/app-mac/eventkit";
import { configFromEnv } from "./config";

const config = configFromEnv();
const builder = new HelperBuilder({ binDir: join(config.dataDir, "bin") });
const result = await builder.build();
if (result.ok) {
  const size = Bun.file(result.binary).size;
  const how = result.built ? `Built in ${(result.ms / 1000).toFixed(1)} s` : "Already built";
  console.log(`${how}: ${result.binary} (${size} bytes)`);
} else {
  const why =
    result.fallback === "no_xcode"
      ? "Xcode is not on this Mac, so Calendar and Reminders use AppleScript."
      : `The build failed, so Calendar and Reminders use AppleScript. ${result.detail}`;
  console.error(why);
  process.exit(1);
}

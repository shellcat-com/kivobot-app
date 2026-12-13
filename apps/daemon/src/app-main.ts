// The entry point of the compiled daemon in the self-contained app (M3, T53):
// `bun build --compile` makes one executable from this file (see apps/desktop/src/app-build.ts).
// With `--kivobot-helper=<name>` it runs one of the daemon's helper scripts, which Bun runs
// as files from the repository; with anything else it is kivobotd, as main.ts.
//
// The helper scripts run their code when they load, so each import stays behind its check.

import { helperFromArgv } from "@kivobot/engine-kit/app-bundle";

const helper = helperFromArgv(process.argv);
if (helper === "acp-bridge") {
  await import("../../../packages/engine-acp/src/bridge/main");
} else if (helper === "probe-runner") {
  await import("../../../packages/connections/src/probe-runner");
} else {
  await import("./main");
}

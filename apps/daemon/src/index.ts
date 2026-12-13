// kivobotd: entry, gateway, RPC handlers, wiring. `main.ts` starts it from the command line.
export { configFromEnv, type DaemonConfig, VERSION } from "./config";
export { DataFolderInUseError, LOCK_FILE } from "./data-lock";
export { SESSION_TTL_MS } from "./http/auth";
export { type Daemon, type StartOptions, startDaemon } from "./server";

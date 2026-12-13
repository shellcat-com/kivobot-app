import { homedir } from "node:os";
import { join, resolve, sep } from "node:path";
import { isCompiled, resourcePath } from "@kivobot/engine-kit/app-bundle";
import { defaultDataDir } from "@kivobot/engine-kit/platform";

export const VERSION = "0.1.0";

export interface DaemonConfig {
  /** The port to try first. 0 picks any free port (tests). */
  port: number;
  /** How many ports after `port` to try when it is taken. */
  portAttempts: number;
  dataDir: string;
  /** KIVOBOT_DEV=1: the mock connections exist and dev origins are accepted. */
  dev: boolean;
  /** Origins accepted on top of the daemon's own, in dev mode only (master plan 7.1). */
  devOrigins: string[];
  /** The built web app, or null when there is none. */
  webDir: string | null;
  /** The folder for default bot workspaces. */
  workspaceRoot: string;
  /** Multiplies the mock engine's waits. Dev only. */
  mockDelayScale: number;
  /** Open the launch address in the browser after start. */
  openBrowser: boolean;
  /** Dev only: KIVOBOT_ENGINES=none starts with no real engines (tests that start main.ts). */
  noRealEngines: boolean;
  /** Dev only: KIVOBOT_REGISTRY_URL, a fake MCP registry for the browser tests (M2, T45). */
  registryUrl?: string | null;
}

/** ~/Library/Application Support/KivoBot on macOS; Windows and Linux in platform (T55). */
const DEFAULT_DATA_DIR = defaultDataDir();
/** The built web app: in the self-contained app's resources (T53), else apps/web/dist. */
const DEFAULT_WEB_DIR = resourcePath("web") ?? resolve(import.meta.dir, "..", "..", "web", "dist");

/**
 * Reads the daemon's settings from the environment. The compiled daemon (the self-contained
 * app) serves the web app from its own resources and does not read KIVOBOT_WEB_DIR: that
 * variable is for the repository and the tests.
 */
export function configFromEnv(
  env: Record<string, string | undefined> = process.env,
  compiled: boolean = isCompiled(),
): DaemonConfig {
  const dev = env.KIVOBOT_DEV === "1";
  const port = env.KIVOBOT_PORT ? Number(env.KIVOBOT_PORT) : 47100;
  if (!Number.isInteger(port) || port < 0 || port > 65_535) {
    throw new Error(`KIVOBOT_PORT is not a port: ${env.KIVOBOT_PORT}`);
  }
  return {
    port,
    portAttempts: 20,
    dataDir: resolve(env.KIVOBOT_DATA_DIR ?? DEFAULT_DATA_DIR),
    dev,
    devOrigins: dev
      ? (env.KIVOBOT_DEV_ORIGINS ?? "")
          .split(",")
          .map((o) => o.trim())
          .filter(Boolean)
      : [],
    webDir: !compiled && env.KIVOBOT_WEB_DIR ? resolve(env.KIVOBOT_WEB_DIR) : DEFAULT_WEB_DIR,
    workspaceRoot: resolve(env.KIVOBOT_WORKSPACE_DIR ?? join(homedir(), "KivoBot")),
    mockDelayScale: dev && env.KIVOBOT_MOCK_DELAY_SCALE ? Number(env.KIVOBOT_MOCK_DELAY_SCALE) : 1,
    openBrowser: env.KIVOBOT_OPEN !== "0",
    noRealEngines: dev && env.KIVOBOT_ENGINES === "none",
    registryUrl: dev && env.KIVOBOT_REGISTRY_URL ? env.KIVOBOT_REGISTRY_URL : null,
  };
}

/** Replaces the home folder with ~, so a path names no user (master plan 7.5). */
export function tildePath(path: string): string {
  const home = homedir();
  const under = path.startsWith(`${home}/`) || (sep === "\\" && path.startsWith(`${home}\\`));
  return path === home || under ? `~${path.slice(home.length)}` : path;
}

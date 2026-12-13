// What the daemon gives the connections service for T40: where variable values live, how the
// newest versions are read, and the dev-only switches the browser tests use.

import { BUILD_CATALOG, type CatalogEntry } from "@kivobot/connections";
import {
  dataScope,
  memorySecrets,
  type ProviderSecrets,
  systemProviderSecrets,
} from "@kivobot/connections/secrets";
import { fetchLatestVersion, type VersionSource } from "@kivobot/connections/versions";
import type { DaemonConfig } from "./config";

type Env = Record<string, string | undefined>;

/**
 * The macOS Keychain, under a service name with a hash of the data folder, so two KivoBot
 * copies keep their values apart. A dev daemon keeps values in memory instead, so tests and
 * dev runs never write to the user's Keychain, unless KIVOBOT_KEYCHAIN=1.
 * Windows uses the Credential Manager and Linux the Secret Service (T55, untested).
 */
export function providerSecrets(config: DaemonConfig, env: Env = process.env): ProviderSecrets {
  if (config.dev && env.KIVOBOT_KEYCHAIN !== "1") return memorySecrets();
  return systemProviderSecrets(dataScope(config.dataDir), { path: env.PATH ?? "" });
}

/**
 * Reads the newest version from the program's registry. A dev daemon without real engines
 * reads none; KIVOBOT_FAKE_LATEST=<version> answers that version for every program (tests).
 */
export function latestVersionReader(
  config: DaemonConfig,
  env: Env = process.env,
): ((source: VersionSource) => Promise<string | null>) | undefined {
  if (config.dev && env.KIVOBOT_FAKE_LATEST) {
    const version = env.KIVOBOT_FAKE_LATEST;
    return async () => version;
  }
  if (config.dev && config.noRealEngines) return undefined;
  return (source) => fetchLatestVersion(source);
}

/**
 * Dev only, for browser tests: KIVOBOT_DEV_CATALOG=<id,id> looks for those engines of this
 * build, even with KIVOBOT_ENGINES=none, and KIVOBOT_ENGINE_PATH is the PATH they are looked
 * for on. null: no change.
 */
export function devEngines(
  config: DaemonConfig,
  env: Env = process.env,
): { catalog?: readonly CatalogEntry[]; path?: () => Promise<string> } | null {
  if (!config.dev) return null;
  const ids = (env.KIVOBOT_DEV_CATALOG ?? "").split(",").map((s) => s.trim());
  const listed = BUILD_CATALOG.filter((entry) => ids.includes(entry.id));
  const enginePath = env.KIVOBOT_ENGINE_PATH;
  if (listed.length === 0 && !enginePath) return null;
  return {
    ...(listed.length > 0 ? { catalog: listed } : {}),
    ...(enginePath ? { path: async () => enginePath } : {}),
  };
}

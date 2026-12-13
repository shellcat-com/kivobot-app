import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { type HostSystem, hostSystem } from "@kivobot/engine-kit/platform";

// Where the Chromium is (M2, T42). KivoBot downloads nothing: it uses the build the browser
// tests already cache in ~/Library/Caches/ms-playwright. The background browser is the
// headless shell; the sign-in window is Chrome for Testing from the same cache. When neither
// is there, the feature says so and stays off.
// Windows and Linux look in Playwright's cache folder there (T55, untested).

export interface ChromiumPaths {
  /** The headless shell, for the browser the bot drives. null when it is missing. */
  headless: string | null;
  /** Chrome for Testing, for the sign-in window. null when it is missing. */
  headed: string | null;
}

const HEADLESS = /^chromium_headless_shell-(\d+)$/;
const HEADED = /^chromium-(\d+)$/;
const HEADLESS_BIN = "chrome-headless-shell-mac-arm64/chrome-headless-shell";
const HEADED_BIN =
  "chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing";

/** The programs inside one cached build, per system. */
export function chromiumBins(system: HostSystem): { headless: string; headed: string } {
  if (system === "windows") {
    return {
      headless: "chrome-headless-shell-win64/chrome-headless-shell.exe",
      headed: "chrome-win64/chrome.exe",
    };
  }
  if (system === "linux") {
    return {
      headless: "chrome-headless-shell-linux64/chrome-headless-shell",
      headed: "chrome-linux64/chrome",
    };
  }
  return { headless: HEADLESS_BIN, headed: HEADED_BIN };
}

/** Playwright's cache folder: Library/Caches on macOS, %LOCALAPPDATA% on Windows, XDG on Linux. */
export function playwrightCacheDir(
  system: HostSystem = hostSystem(),
  env: Record<string, string | undefined> = process.env,
  home: string = homedir(),
): string {
  if (system === "windows") {
    return join(env.LOCALAPPDATA ?? join(home, "AppData", "Local"), "ms-playwright");
  }
  if (system === "linux") return join(env.XDG_CACHE_HOME ?? join(home, ".cache"), "ms-playwright");
  return join(home, "Library/Caches/ms-playwright");
}

function newest(root: string, pattern: RegExp, bin: string): string | null {
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return null;
  }
  const found = names
    .map((name) => ({ name, build: Number(pattern.exec(name)?.[1] ?? Number.NaN) }))
    .filter((d) => Number.isFinite(d.build))
    .sort((a, b) => b.build - a.build)
    .map((d) => join(root, d.name, bin))
    .find((path) => existsSync(path));
  return found ?? null;
}

/**
 * The cached Chromium, newest build first. `KIVO_CHROMIUM` names the headless one and
 * `KIVO_CHROMIUM_HEADED` the window one, as for the browser tests.
 */
export function findChromium(
  env: Record<string, string | undefined> = process.env,
  cacheDir = playwrightCacheDir(),
  system: HostSystem = hostSystem(),
): ChromiumPaths {
  const bins = chromiumBins(system);
  const fromEnv = (name: string) => {
    const value = env[name];
    return value && existsSync(value) ? value : null;
  };
  return {
    headless: fromEnv("KIVO_CHROMIUM") ?? newest(cacheDir, HEADLESS, bins.headless),
    headed: fromEnv("KIVO_CHROMIUM_HEADED") ?? newest(cacheDir, HEADED, bins.headed),
  };
}

// @kivobot/engine-kit/app-bundle: where the daemon's own files are (M3, T53).
//
// From the repository, Bun runs the TypeScript files and every file sits next to its code.
// In the self-contained app, the daemon is one executable made by `bun build --compile`: its
// code lives in Bun's virtual folder, and the files it reads (the web app, migrations, the
// Mac scripts, the EventKit source, playwright-core) ship in the app's resources folder. Its
// helper scripts (the ACP bridge, the probe runner) run as the same executable with a flag.

import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { type HostSystem, hostSystem } from "../platform/system";

/** The flag that makes the compiled daemon run one of its helpers instead of the daemon. */
export const HELPER_FLAG = "--kivobot-helper";

export type HelperName = "acp-bridge" | "probe-runner";

/**
 * Where Bun keeps a compiled executable's code: `/$bunfs/` on macOS and Linux, `B:\~BUN\` on
 * Windows.
 */
export function isCompiledDir(dir: string): boolean {
  return dir.startsWith("/$bunfs/") || /^[A-Za-z]:[\\/]~BUN([\\/]|$)/.test(dir);
}

/** True inside the compiled daemon. */
export function isCompiled(): boolean {
  return isCompiledDir(import.meta.dir);
}

export interface ResourcesInput {
  compiled: boolean;
  execPath: string;
  /** The system the daemon runs on. Default: this one. */
  system?: HostSystem;
  /** Linux only: true when a folder exists. Default: the file system. */
  exists?: (path: string) => boolean;
}

/** Where Tauri's deb and AppImage put resources, from the executable's `bin` folder. */
const LINUX_RESOURCE_DIRS = [
  ["..", "lib", "KivoBot", "kivobot-files"],
  ["..", "lib", "kivobot", "kivobot-files"],
] as const;

/**
 * The resources folder, or null when the daemon runs from the repository.
 * On macOS, the executable sits in `KivoBot.app/Contents/MacOS/` and the files in
 * `Contents/Resources/kivobot-files/`. In a Linux package the executable sits in `usr/bin/`
 * and the files in `usr/lib/<app>/kivobot-files/`; Tauri names that folder for the product or
 * the program, so both are tried. Otherwise (Windows, a Linux build not installed) they sit
 * in `kivobot-files/` next to the executable. Windows and Linux are untested (T55).
 *
 * The `usr/lib` lookup runs on Linux only. On a Mac a daemon in some `bin` folder never
 * looks in `../lib`, a folder the app does not own there.
 *
 * The place comes from the executable alone. No variable moves it: the daemon runs code from
 * this folder (playwright-core, the Mac scripts), so a variable that named another folder
 * would let anything that sets the app's environment choose that code.
 */
export function resourcesDirFor(input: ResourcesInput): string | null {
  if (!input.compiled) return null;
  const exeDir = dirname(input.execPath);
  if (exeDir.endsWith("/Contents/MacOS")) return join(exeDir, "..", "Resources", "kivobot-files");
  if ((input.system ?? hostSystem()) === "linux" && exeDir.endsWith("/bin")) {
    const exists = input.exists ?? existsSync;
    for (const parts of LINUX_RESOURCE_DIRS) {
      const dir = join(exeDir, ...parts);
      if (exists(dir)) return dir;
    }
  }
  return join(exeDir, "kivobot-files");
}

let cached: string | null | undefined;

/** The resources folder of this process, or null from the repository. */
export function resourcesDir(): string | null {
  if (cached === undefined) {
    cached = resourcesDirFor({ compiled: isCompiled(), execPath: process.execPath });
  }
  return cached;
}

/** A path inside the resources folder, or null from the repository. */
export function resourcePath(...parts: string[]): string | null {
  const root = resourcesDir();
  return root === null ? null : join(root, ...parts);
}

/**
 * The command that starts a helper script as its own process: the compiled daemon with the
 * helper flag, else this Bun with the script file.
 */
export function helperCommand(
  name: HelperName,
  script: string,
  compiled = isCompiled(),
  execPath = process.execPath,
): string[] {
  return compiled ? [execPath, `${HELPER_FLAG}=${name}`] : [execPath, script];
}

/** The helper named on a command line (`argv` as Bun gives it), or null for the daemon. */
export function helperFromArgv(argv: readonly string[]): HelperName | null {
  const arg = argv[2];
  if (arg === `${HELPER_FLAG}=acp-bridge`) return "acp-bridge";
  if (arg === `${HELPER_FLAG}=probe-runner`) return "probe-runner";
  return null;
}

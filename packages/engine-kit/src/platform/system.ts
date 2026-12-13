// Which system KivoBot runs on, and the parts that differ by system: the data folder, opening
// a link or a folder, the PATH lookup, where secrets live, and which Mac-only features are
// hidden (M3, T55). Only macOS is tested. Every Windows and Linux branch here is written from
// the systems' documentation and has never run (docs/platforms.md).
//
// Each function takes the system as an argument, so the tests run every branch on this Mac.

import { homedir } from "node:os";
import { posix, win32 } from "node:path";

export type HostSystem = "mac" | "windows" | "linux";

/**
 * The system for a Node platform name. Any Unix that is not macOS (Linux, the BSDs) takes the
 * Linux branches.
 */
export function hostSystem(platform: string = process.platform): HostSystem {
  if (platform === "darwin") return "mac";
  if (platform === "win32") return "windows";
  return "linux";
}

/** What each system has. A feature that is false is hidden or refused there. */
export interface SystemFeatures {
  /** Mail, Notes, Calendar and the other Mac apps (packages/app-mac). */
  macApps: boolean;
  /** The Calendar helper built with swiftc. */
  eventKit: boolean;
  /** Snapshot a window (screencapture). */
  snapshots: boolean;
  /** System Settings privacy pages. */
  privacySettings: boolean;
  /** Site and Mac app icons are redrawn by `sips`. Without it, apps keep their letter tile. */
  iconRedraw: boolean;
  /** The PATH comes from the login shell. */
  loginShellPath: boolean;
  /** Engines run in their own process group, stopped with a signal to the group. */
  processGroups: boolean;
  /** The phone access notice is shown by the system. */
  phoneNotice: boolean;
  /** Where provider values live. */
  secrets: "keychain" | "credential-manager" | "secret-service";
}

export const SYSTEM_FEATURES: Readonly<Record<HostSystem, Readonly<SystemFeatures>>> = {
  mac: {
    macApps: true,
    eventKit: true,
    snapshots: true,
    privacySettings: true,
    iconRedraw: true,
    loginShellPath: true,
    processGroups: true,
    phoneNotice: true,
    secrets: "keychain",
  },
  windows: {
    macApps: false,
    eventKit: false,
    snapshots: false,
    privacySettings: false,
    iconRedraw: false,
    loginShellPath: false,
    processGroups: false,
    phoneNotice: false,
    secrets: "credential-manager",
  },
  linux: {
    macApps: false,
    eventKit: false,
    snapshots: false,
    privacySettings: false,
    iconRedraw: false,
    loginShellPath: true,
    processGroups: true,
    phoneNotice: true,
    secrets: "secret-service",
  },
};

export function featuresOf(system: HostSystem = hostSystem()): Readonly<SystemFeatures> {
  return SYSTEM_FEATURES[system];
}

export type Env = Record<string, string | undefined>;

/**
 * The app's data folder.
 * - macOS: ~/Library/Application Support/KivoBot
 * - Windows: %APPDATA%\KivoBot (the roaming folder), else ~\AppData\Roaming\KivoBot
 * - Linux: $XDG_DATA_HOME/kivobot when it is an absolute path, else ~/.local/share/kivobot
 */
export function defaultDataDir(
  system: HostSystem = hostSystem(),
  env: Env = process.env,
  home: string = homedir(),
): string {
  if (system === "mac") return posix.join(home, "Library", "Application Support", "KivoBot");
  if (system === "windows") {
    const appData = env.APPDATA && win32.isAbsolute(env.APPDATA) ? env.APPDATA : null;
    return win32.join(appData ?? win32.join(home, "AppData", "Roaming"), "KivoBot");
  }
  const xdg = env.XDG_DATA_HOME && posix.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : null;
  return posix.join(xdg ?? posix.join(home, ".local", "share"), "kivobot");
}

/** The Windows programs KivoBot starts, and where each sits below the Windows folder. */
const WINDOWS_PROGRAMS = {
  "powershell.exe": ["System32", "WindowsPowerShell", "v1.0", "powershell.exe"],
  "taskkill.exe": ["System32", "taskkill.exe"],
  "tasklist.exe": ["System32", "tasklist.exe"],
  "rundll32.exe": ["System32", "rundll32.exe"],
  // Explorer is the one that sits in the Windows folder itself, not in System32.
  "explorer.exe": ["explorer.exe"],
} as const;

export type WindowsProgram = keyof typeof WINDOWS_PROGRAMS;

/** The Windows folder: %SystemRoot% when it is an absolute path, else C:\Windows. */
export function windowsRoot(env: Env = process.env): string {
  const root = env.SystemRoot ?? env.SYSTEMROOT ?? env.systemroot;
  return root && /^[A-Za-z]:[\\/]/.test(root) ? root : "C:\\Windows";
}

/**
 * The full path of a Windows program. A bare name such as `taskkill.exe` is looked up in the
 * program's own folder, the working folder and the PATH, so a file of that name planted in
 * one of those would run instead. The full path names the system's own copy.
 */
export function windowsProgram(name: WindowsProgram, env: Env = process.env): string {
  return win32.join(windowsRoot(env), ...WINDOWS_PROGRAMS[name]);
}

/** The command that opens a web address in the default browser. */
export function openUrlCommand(
  url: string,
  system: HostSystem = hostSystem(),
  env: Env = process.env,
): string[] {
  if (system === "mac") return ["/usr/bin/open", url];
  // rundll32 hands the address to the default browser without a shell, so `&` and `^` in it
  // mean nothing. `start` would need cmd.exe, which reads them.
  if (system === "windows") {
    return [windowsProgram("rundll32.exe", env), "url.dll,FileProtocolHandler", url];
  }
  return ["xdg-open", url];
}

export interface RevealCommand {
  argv: string[];
  /** False when the program's exit code says nothing: explorer.exe exits 1 when it worked. */
  exitCodeMeaningful: boolean;
}

/**
 * The command that shows a file in the system's file manager.
 * - macOS: Finder, with the file selected.
 * - Windows: File Explorer, with the file selected. `/select,` and the path are two
 *   arguments. A path with a space is then quoted by itself, and the command line reads
 *   `explorer.exe /select, "C:\My Files\a.txt"`, which Explorer understands. As one argument
 *   the quotes would go around `/select,` too, and Explorer would open the wrong folder.
 * - Linux: the file's folder in the default file manager (xdg-open cannot select a file).
 */
export function revealCommand(
  file: string,
  system: HostSystem = hostSystem(),
  env: Env = process.env,
): RevealCommand {
  if (system === "mac") return { argv: ["/usr/bin/open", "-R", file], exitCodeMeaningful: true };
  if (system === "windows") {
    return {
      argv: [windowsProgram("explorer.exe", env), "/select,", file],
      exitCodeMeaningful: false,
    };
  }
  return { argv: ["xdg-open", posix.dirname(file)], exitCodeMeaningful: true };
}

/**
 * Folders added after the PATH, in this order. `~/` is the home folder.
 * - macOS: as before T55.
 * - Linux: the user's own folders, then /usr/local/bin and snap's folder.
 * - Windows: npm's global folder, Bun's, and scoop's shims.
 */
export function fallbackDirs(system: HostSystem = hostSystem()): string[] {
  if (system === "mac")
    return ["~/.local/bin", "/opt/homebrew/bin", "/usr/local/bin", "~/.bun/bin"];
  if (system === "windows") {
    return ["~/AppData/Roaming/npm", "~/.bun/bin", "~/.local/bin", "~/scoop/shims"];
  }
  return ["~/.local/bin", "/usr/local/bin", "~/.bun/bin", "/snap/bin"];
}

/** A fallback folder with `~/` replaced by the home folder, in the system's own form. */
export function expandHome(dir: string, home: string, system: HostSystem = hostSystem()): string {
  if (!dir.startsWith("~/")) return dir;
  const path = system === "windows" ? win32 : posix;
  return path.join(home, ...dir.slice(2).split("/"));
}

/** The PATH separator of a system. */
export function pathDelimiter(system: HostSystem = hostSystem()): string {
  return system === "windows" ? ";" : ":";
}

/** What Windows tries after a bare program name when PATHEXT is not set. */
const DEFAULT_PATHEXT = ".COM;.EXE;.BAT;.CMD";

/**
 * The file names `name` may have on PATH. On Windows a bare name is tried with each PATHEXT
 * ending (`claude` becomes `claude.exe`, `claude.cmd`, ...). Elsewhere it is the name alone.
 */
export function executableNames(
  name: string,
  system: HostSystem = hostSystem(),
  env: Env = process.env,
): string[] {
  if (system !== "windows") return [name];
  const exts = (env.PATHEXT ?? DEFAULT_PATHEXT)
    .split(";")
    .map((ext) => ext.trim().toLowerCase())
    .filter((ext) => ext.startsWith("."));
  const lower = name.toLowerCase();
  if (exts.some((ext) => lower.endsWith(ext))) return [name];
  return exts.map((ext) => `${name}${ext}`);
}

/** True when `name` is a path rather than a bare program name. */
export function hasDirectory(name: string, system: HostSystem = hostSystem()): boolean {
  return system === "windows" ? /[\\/]/.test(name) : name.includes("/");
}

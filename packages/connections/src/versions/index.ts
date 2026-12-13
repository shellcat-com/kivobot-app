// The provider update button (M2, T40): the newest version of each program, read from its
// package registry, and the command that updates it the way it was installed. A registry
// request carries the package name and nothing about the user. Since T51 the daemon runs
// that command as an argument list, and only when the user clicks Update (ADR 0024).

import { readFileSync, realpathSync } from "node:fs";
import type { UpdateMethod } from "@kivobot/contracts";

/** Where the newest version of a program is listed. */
export type VersionSource =
  | { kind: "npm"; name: string }
  | { kind: "pypi"; name: string }
  | { kind: "github"; repo: string }
  | { kind: "brew"; formula: string };

export interface UpdateInfo {
  /** Where the newest version is listed. null: nowhere KivoBot can read. */
  source: VersionSource | null;
  /** The program's own update command, used when the install method is not a package manager. */
  selfUpdate: string | null;
  /** The npm package, when the program can be installed with npm. */
  npm: string | null;
  /** The PyPI package, for a program installed with uv or pipx. */
  pypi: string | null;
  /** The Homebrew formula or cask. */
  brew: string | null;
  /** Which of the two `brew` names: Homebrew lists it as a formula or as a cask, not both. */
  brewKind: "formula" | "cask" | null;
}

const none = {
  source: null,
  selfUpdate: null,
  npm: null,
  pypi: null,
  brew: null,
  brewKind: null,
};

/**
 * By catalog id. Each name was checked against the vendor's install page and the registry on
 * 2026-11-24. The sources are in docs/plans/m2/t51-package-names.md. A name is only used
 * for an update after the installed files say the same name (`updateMethodFor`).
 */
export const UPDATE_INFO: Readonly<Record<string, UpdateInfo>> = {
  claude: {
    source: { kind: "npm", name: "@anthropic-ai/claude-code" },
    selfUpdate: "claude update",
    npm: "@anthropic-ai/claude-code",
    pypi: null,
    brew: "claude-code",
    brewKind: "cask",
  },
  codex: {
    source: { kind: "npm", name: "@openai/codex" },
    selfUpdate: null,
    npm: "@openai/codex",
    pypi: null,
    brew: "codex",
    brewKind: "cask",
  },
  opencode: {
    source: { kind: "npm", name: "opencode-ai" },
    selfUpdate: "opencode upgrade",
    npm: "opencode-ai",
    pypi: null,
    brew: "opencode",
    brewKind: "formula",
  },
  cursor: { ...none, selfUpdate: "agent update" },
  grok: {
    ...none,
    source: { kind: "npm", name: "@xai-official/grok" },
    npm: "@xai-official/grok",
  },
  gemini: {
    source: { kind: "npm", name: "@google/gemini-cli" },
    selfUpdate: null,
    npm: "@google/gemini-cli",
    pypi: null,
    brew: "gemini-cli",
    brewKind: "formula",
  },
  goose: {
    ...none,
    source: { kind: "github", repo: "aaif-goose/goose" },
    selfUpdate: "goose update",
    brew: "block-goose-cli",
    brewKind: "formula",
  },
  qwen: {
    source: { kind: "npm", name: "@qwen-code/qwen-code" },
    selfUpdate: null,
    npm: "@qwen-code/qwen-code",
    pypi: null,
    brew: "qwen-code",
    brewKind: "formula",
  },
  kimi: {
    ...none,
    source: { kind: "npm", name: "@moonshot-ai/kimi-code" },
    selfUpdate: "kimi upgrade",
    npm: "@moonshot-ai/kimi-code",
  },
  copilot: {
    source: { kind: "npm", name: "@github/copilot" },
    selfUpdate: "copilot update",
    npm: "@github/copilot",
    pypi: null,
    brew: "copilot-cli",
    brewKind: "cask",
  },
  kiro: { ...none, selfUpdate: "kiro-cli update", brew: "kiro-cli", brewKind: "cask" },
  antigravity: { ...none, selfUpdate: "agy update" },
  hermes: { ...none, selfUpdate: "hermes update" },
};

export function updateInfoFor(id: string): UpdateInfo | null {
  return UPDATE_INFO[id] ?? null;
}

/**
 * How the program at `binaryPath` was installed, from where its real file lives. A symlink in
 * /opt/homebrew/bin may point into npm's global folder, Homebrew's Cellar, or a uv tool.
 */
export function installMethod(
  realPath: string,
): "npm" | "brew" | "brew_cask" | "uv" | "pipx" | "other" {
  if (realPath.includes("/node_modules/")) return "npm";
  if (realPath.includes("/Caskroom/")) return "brew_cask";
  if (realPath.includes("/Cellar/")) return "brew";
  if (realPath.includes("/uv/tools/")) return "uv";
  if (realPath.includes("/pipx/venvs/")) return "pipx";
  return "other";
}

/** Reads the `name` of a package.json, or null when the file cannot be read. */
export type PackageNameReader = (packageJsonPath: string) => string | null;

export const readPackageName: PackageNameReader = (packageJsonPath) => {
  try {
    const raw = JSON.parse(readFileSync(packageJsonPath, "utf8")) as { name?: unknown };
    return typeof raw.name === "string" ? raw.name : null;
  } catch {
    return null;
  }
};

/** The folder names of a path, with either slash. */
function segments(path: string): string[] {
  return path.split(/[\\/]+/);
}

/**
 * The npm package a real path belongs to: the name in the package.json of the outermost
 * package folder under `node_modules`. null when the folder and its package.json disagree,
 * or the file cannot be read. A path that only has `node_modules` in it proves nothing.
 */
export function npmPackageOf(
  realPath: string,
  readName: PackageNameReader = readPackageName,
): string | null {
  const parts = segments(realPath);
  const at = parts.indexOf("node_modules");
  const first = parts[at + 1];
  if (at < 0 || !first) return null;
  const scoped = first.startsWith("@");
  const second = parts[at + 2];
  if (scoped && !second) return null;
  const folder = scoped ? `${first}/${second}` : first;
  const root = parts.slice(0, at + (scoped ? 3 : 2)).join("/");
  const name = readName(`${root}/package.json`);
  return name === folder ? name : null;
}

/** The folder right under `parent` in a path: Homebrew's `Cellar/<formula>/<version>/…`. */
function folderUnder(realPath: string, parent: readonly string[]): string | null {
  const parts = segments(realPath);
  for (let i = 0; i + parent.length < parts.length; i++) {
    if (parent.every((word, j) => parts[i + j] === word)) return parts[i + parent.length] ?? null;
  }
  return null;
}

/**
 * The command that updates the program, for the user to copy. null when none is known, or
 * when the files are in a package manager's folder under another name than the table's.
 */
export function updateCommandFor(
  id: string,
  realPath: string | null,
  readName: PackageNameReader = readPackageName,
): string | null {
  const info = updateInfoFor(id);
  if (!info) return null;
  switch (updateMethodFor(id, realPath, readName)) {
    case "npm":
      return `npm install -g ${info.npm}@latest`;
    case "brew":
      return `brew upgrade ${info.brew}`;
    case "brew_cask":
      return `brew upgrade --cask ${info.brew}`;
    case "uv":
      return `uv tool upgrade ${info.pypi}`;
    case "pipx":
      return `pipx upgrade ${info.pypi}`;
    case "self":
      return info.selfUpdate;
    default:
      // Outside every package manager's folders, npm is the usual way in. Display only.
      if (realPath && installMethod(realPath) !== "other") return null;
      return info.npm ? `npm install -g ${info.npm}@latest` : null;
  }
}

/**
 * The words after the binary for each program's own updater: `claude update` runs as
 * `[<claude's path>, "update"]`. Written out here so nothing splits a command at run time.
 * A test checks they match `UPDATE_INFO.selfUpdate`.
 */
export const SELF_UPDATE_ARGS: Readonly<Record<string, readonly string[]>> = {
  claude: ["update"],
  opencode: ["upgrade"],
  cursor: ["update"],
  goose: ["update"],
  kimi: ["upgrade"],
  copilot: ["update"],
  kiro: ["update"],
  antigravity: ["update"],
  hermes: ["update"],
};

/** The package managers an update can run. The daemon finds each on the engines' PATH. */
export const UPDATE_TOOLS = ["npm", "brew", "uv", "pipx"] as const;
export type UpdateTool = (typeof UPDATE_TOOLS)[number];

/**
 * How the program at `realPath` is updated (M2, T51). The path's shape only says which
 * package manager to ask. The method counts once the installed files name the same package
 * as the table: the package.json above the file for npm, the Cellar or Caskroom folder for
 * Homebrew, the tool folder for uv and pipx. A file in a package manager's folder under any
 * other name gets `none`, so the user sees the manual note and no Update button.
 */
export function updateMethodFor(
  id: string,
  realPath: string | null,
  readName: PackageNameReader = readPackageName,
): UpdateMethod {
  const info = updateInfoFor(id);
  if (!info) return "none";
  const shape = realPath ? installMethod(realPath) : "other";
  if (realPath === null || shape === "other") return SELF_UPDATE_ARGS[id] ? "self" : "none";
  let same = false;
  if (shape === "npm") same = info.npm !== null && npmPackageOf(realPath, readName) === info.npm;
  else if (shape === "brew")
    same = info.brewKind === "formula" && folderUnder(realPath, ["Cellar"]) === info.brew;
  else if (shape === "brew_cask")
    same = info.brewKind === "cask" && folderUnder(realPath, ["Caskroom"]) === info.brew;
  else if (shape === "uv")
    same = info.pypi !== null && folderUnder(realPath, ["uv", "tools"]) === info.pypi;
  else same = info.pypi !== null && folderUnder(realPath, ["pipx", "venvs"]) === info.pypi;
  return same ? shape : "none";
}

/**
 * The update command as an argument list, never a shell string (M2, T51). A package manager
 * comes first by name (`npm`, `brew`, `uv`, `pipx`), for the daemon to find on the PATH. The
 * program's own updater starts with `binaryPath`. null: no way to update it is known.
 */
export function updateArgvFor(
  id: string,
  realPath: string | null,
  binaryPath: string | null = realPath,
  readName: PackageNameReader = readPackageName,
): string[] | null {
  const info = updateInfoFor(id);
  if (!info) return null;
  switch (updateMethodFor(id, realPath, readName)) {
    case "npm":
      return ["npm", "install", "-g", `${info.npm}@latest`];
    case "brew":
      return ["brew", "upgrade", info.brew as string];
    case "brew_cask":
      return ["brew", "upgrade", "--cask", info.brew as string];
    case "uv":
      return ["uv", "tool", "upgrade", info.pypi as string];
    case "pipx":
      return ["pipx", "upgrade", info.pypi as string];
    case "self": {
      const args = SELF_UPDATE_ARGS[id];
      return binaryPath && args ? [binaryPath, ...args] : null;
    }
    default:
      return null;
  }
}

/** The real file behind a binary path, or the path itself when it cannot be read. */
export function realBinaryPath(binaryPath: string): string {
  try {
    return realpathSync(binaryPath);
  } catch {
    return binaryPath;
  }
}

export type Fetcher = (
  url: string,
  init: { signal: AbortSignal; headers: Record<string, string> },
) => Promise<{
  ok: boolean;
  json(): Promise<unknown>;
}>;

/** The address that lists the newest version. */
export function sourceUrl(source: VersionSource): string {
  switch (source.kind) {
    case "npm":
      return `https://registry.npmjs.org/${source.name.replace("/", "%2F")}/latest`;
    case "pypi":
      return `https://pypi.org/pypi/${encodeURIComponent(source.name)}/json`;
    case "github":
      return `https://api.github.com/repos/${source.repo}/releases/latest`;
    case "brew":
      return `https://formulae.brew.sh/api/formula/${encodeURIComponent(source.formula)}.json`;
  }
}

/** Reads the version out of a registry answer. */
export function versionFrom(source: VersionSource, body: unknown): string | null {
  const record = (body ?? {}) as Record<string, unknown>;
  let raw: unknown = null;
  if (source.kind === "npm") raw = record.version;
  else if (source.kind === "pypi")
    raw = (record.info as Record<string, unknown> | undefined)?.version;
  else if (source.kind === "github") raw = record.tag_name;
  else raw = (record.versions as Record<string, unknown> | undefined)?.stable;
  if (typeof raw !== "string") return null;
  const match = /(\d+)\.(\d+)\.(\d+)(?:[-.][0-9A-Za-z.]+)?/.exec(raw);
  return match ? match[0] : null;
}

/** The newest version from its registry, or null when it cannot be read in time. */
export async function fetchLatestVersion(
  source: VersionSource,
  fetcher: Fetcher = fetch as unknown as Fetcher,
  timeoutMs = 8_000,
): Promise<string | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetcher(sourceUrl(source), {
      signal: controller.signal,
      headers: { accept: "application/json", "user-agent": "KivoBot" },
    });
    if (!response.ok) return null;
    return versionFrom(source, await response.json());
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * -1, 0, or 1. Compares the numbers only: "1.20.0" is newer than "1.19.5". A version with a
 * suffix ("1.2.0-beta") counts as older than the plain one.
 */
export function compareVersions(a: string, b: string): number {
  const parse = (v: string) => {
    const [main = "", suffix] = v.split(/-(.+)/, 2);
    return { nums: main.split(".").map((n) => Number.parseInt(n, 10) || 0), suffix };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d !== 0) return d > 0 ? 1 : -1;
  }
  if (x.suffix && !y.suffix) return -1;
  if (!x.suffix && y.suffix) return 1;
  return 0;
}

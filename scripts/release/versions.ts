// Every place KivoBot's version is written (T56). `release:check` reads them all and wants one
// version; `version:bump` writes a new one into all of them. tauri.conf.json is the app's own
// version (the bundle and the DMG name take it from there), so it counts as the current one.

import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** x.y.z only: Apple's CFBundleShortVersionString takes numbers, and Tauri wants semver. */
export const VERSION_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export interface VersionSource {
  /** Repo-relative path. */
  file: string;
  /** Which version in the file, when it holds more than one. */
  label: string;
  read(text: string): string | null;
  write(text: string, version: string): string;
}

function jsonVersion(file: string): VersionSource {
  return {
    file,
    label: file,
    read: (text) => {
      const v = (JSON.parse(text) as { version?: unknown }).version;
      return typeof v === "string" ? v : null;
    },
    // Text edit, not JSON.stringify, so the file keeps its own layout.
    write: (text, version) => {
      const re = /^(\s*"version":\s*")[^"]*(")/m;
      if (!re.test(text)) throw new Error(`${file} has no "version" field.`);
      return text.replace(re, `$1${version}$2`);
    },
  };
}

/** The `version = ` line of a Cargo.toml's [package] table. */
function cargoTomlVersion(file: string): VersionSource {
  const re = /(\[package\][^[]*?\nversion\s*=\s*")([^"]*)(")/;
  return {
    file,
    label: file,
    read: (text) => text.match(re)?.[2] ?? null,
    write: (text, version) => {
      if (!re.test(text)) throw new Error(`${file} has no [package] version.`);
      return text.replace(re, `$1${version}$3`);
    },
  };
}

/** One of our own crates in Cargo.lock. */
function cargoLockVersion(file: string, crate: string): VersionSource {
  const re = new RegExp(`(\\nname = "${crate}"\\nversion = ")([^"]*)(")`);
  return {
    file,
    label: `${file} (${crate})`,
    read: (text) => text.match(re)?.[2] ?? null,
    write: (text, version) => {
      if (!re.test(text)) throw new Error(`${file} has no entry for ${crate}.`);
      return text.replace(re, `$1${version}$3`);
    },
  };
}

/** One workspace package in bun.lock (the root is "" and named kivobot). */
function bunLockVersion(file: string, name: string): VersionSource {
  const escaped = name.replace(/[/@.]/g, (c) => `\\${c}`);
  const re = new RegExp(`("name": "${escaped}",\\n\\s*"version": ")([^"]*)(")`);
  return {
    file,
    label: `${file} (${name})`,
    read: (text) => text.match(re)?.[2] ?? null,
    write: (text, version) => {
      if (!re.test(text)) throw new Error(`${file} has no version for ${name}.`);
      return text.replace(re, `$1${version}$3`);
    },
  };
}

/** The workspace package.json files: the root, apps/*, packages/*. */
export function packageFiles(root: string): string[] {
  const files = ["package.json"];
  for (const group of ["apps", "packages"]) {
    const dir = join(root, group);
    if (!existsSync(dir)) continue;
    for (const name of readdirSync(dir).sort()) {
      if (existsSync(join(dir, name, "package.json"))) files.push(`${group}/${name}/package.json`);
    }
  }
  return files;
}

export const TAURI_CONFIG = "apps/desktop/src-tauri/tauri.conf.json";

/** True when a repo-relative package.json path belongs to root package.json's workspaces. */
function inRootWorkspaces(file: string, workspaces: readonly string[]): boolean {
  const folder = file.replace(/\/package\.json$/, "");
  return workspaces.some((pattern) => {
    if (pattern.endsWith("/*")) {
      const prefix = pattern.slice(0, -1);
      return folder.startsWith(prefix) && !folder.slice(prefix.length).includes("/");
    }
    return folder === pattern;
  });
}

/** Every version source in the repo at `root`. */
export function versionSources(root: string): VersionSource[] {
  const sources: VersionSource[] = [jsonVersion(TAURI_CONFIG)];
  const rootPkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8")) as {
    workspaces?: string[];
  };
  const workspaces = rootPkg.workspaces ?? ["apps/*", "packages/*"];
  const names: string[] = [];
  for (const file of packageFiles(root)) {
    sources.push(jsonVersion(file));
    const pkg = JSON.parse(readFileSync(join(root, file), "utf8")) as { name?: string };
    // bun.lock records root workspace packages' versions, not the root or standalone apps (like apps/mobile).
    if (pkg.name && file !== "package.json" && inRootWorkspaces(file, workspaces)) {
      names.push(pkg.name);
    }
  }
  sources.push(cargoTomlVersion("apps/desktop/src-tauri/Cargo.toml"));
  sources.push(cargoTomlVersion("apps/desktop/src-tauri/launcher/Cargo.toml"));
  for (const crate of ["kivobot-desktop", "kivobot-launcher"]) {
    sources.push(cargoLockVersion("apps/desktop/src-tauri/Cargo.lock", crate));
  }
  for (const name of names) sources.push(bunLockVersion("bun.lock", name));
  return sources;
}

export interface Found {
  label: string;
  version: string | null;
}

export function readVersions(root: string): Found[] {
  const cache = new Map<string, string>();
  return versionSources(root).map((source) => {
    let text = cache.get(source.file);
    if (text === undefined) {
      text = readFileSync(join(root, source.file), "utf8");
      cache.set(source.file, text);
    }
    return { label: source.label, version: source.read(text) };
  });
}

/** The app version, and every source that disagrees with it or has none. */
export function checkVersions(found: Found[]): { version: string; wrong: Found[] } {
  const version = found[0]?.version ?? "";
  return { version, wrong: found.filter((f) => f.version !== version) };
}

/** -1, 0, 1, like a sort compare. Both must match VERSION_RE. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return Math.sign(d);
  }
  return 0;
}

// --- CHANGELOG.md ---------------------------------------------------------------------------

const UNRELEASED = "## Unreleased";

/** True when the changelog has a `## <version>` heading. */
export function changelogHas(text: string, version: string): boolean {
  return text
    .split("\n")
    .some((line) => line === `## ${version}` || line.startsWith(`## ${version} `));
}

/**
 * Gives the Unreleased section the new version and today's date, and puts an empty
 * Unreleased section above it. With no Unreleased section, adds the version with a note.
 * Leaves the text alone when the version is already there.
 */
export function bumpChangelog(text: string, version: string, date: string): string {
  if (changelogHas(text, version)) return text;
  const heading = `## ${version} (${date})`;
  const lines = text.split("\n");
  const at = lines.indexOf(UNRELEASED);
  if (at !== -1) {
    lines.splice(at, 1, UNRELEASED, "", heading);
    return lines.join("\n");
  }
  const first = lines.findIndex((line) => line.startsWith("## "));
  const block = [UNRELEASED, "", heading, "", "- No changes written down.", ""];
  if (first === -1) return `${text.trimEnd()}\n\n${block.join("\n")}`;
  lines.splice(first, 0, ...block);
  return lines.join("\n");
}

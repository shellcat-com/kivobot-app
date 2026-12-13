// `bun run version:bump <x.y.z>`: writes one version into every package, the Tauri config, the
// Cargo files and both lock files, and names the Unreleased part of CHANGELOG.md after it.
// The same version again is allowed: it puts every file back in line. A lower one is refused.
// It changes files only; it never commits, tags, or publishes.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  bumpChangelog,
  compareVersions,
  readVersions,
  VERSION_RE,
  versionSources,
} from "./versions";

export const repoRoot = join(import.meta.dir, "..", "..");

export function bump(root: string, version: string, date: string): string[] {
  if (!VERSION_RE.test(version)) {
    throw new Error(`"${version}" is not a version. Use three numbers, like 0.2.0.`);
  }
  const current = readVersions(root)[0]?.version ?? "0.0.0";
  if (compareVersions(version, current) < 0) {
    throw new Error(`${version} is lower than the current version, ${current}.`);
  }
  const texts = new Map<string, string>();
  for (const source of versionSources(root)) {
    const before = texts.get(source.file) ?? readFileSync(join(root, source.file), "utf8");
    texts.set(source.file, source.write(before, version));
  }
  const changelog = join(root, "CHANGELOG.md");
  texts.set("CHANGELOG.md", bumpChangelog(readFileSync(changelog, "utf8"), version, date));
  const changed: string[] = [];
  for (const [file, text] of texts) {
    if (readFileSync(join(root, file), "utf8") === text) continue;
    writeFileSync(join(root, file), text);
    changed.push(file);
  }
  return changed;
}

if (import.meta.main) {
  const version = process.argv[2] ?? "";
  try {
    const today = new Date().toISOString().slice(0, 10);
    const changed = bump(repoRoot, version, today);
    console.log(
      changed.length === 0
        ? `Every file already says ${version}.`
        : `Set ${version} in:\n${changed.map((f) => `  ${f}`).join("\n")}`,
    );
    console.log("Write what changed under the new heading in CHANGELOG.md.");
  } catch (error) {
    console.error((error as Error).message);
    console.error("Usage: bun run version:bump <x.y.z>");
    process.exit(1);
  }
}

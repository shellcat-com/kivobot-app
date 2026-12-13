import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

// Master plan 4.3: packages/core imports nothing from `bun:*`, the store implementation,
// or an engine package. It gets them as injected interfaces. Tests may use bun:test.

const ROOT = import.meta.dir;
const FORBIDDEN = [
  /from\s+["']bun:(?!test["'])/,
  /import\(\s*["']bun:/,
  /from\s+["']@kivobot\/store/,
  /from\s+["']@kivobot\/engine-(claude|codex|acp)/,
  /from\s+["']drizzle-orm/,
  /\bBun\./,
];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return path.endsWith(".ts") ? [path] : [];
  });
}

describe("core boundaries", () => {
  test("no core source file imports bun:*, the store, drizzle, or an engine package", () => {
    const offenders: string[] = [];
    for (const file of files(ROOT)) {
      const isTest = file.endsWith(".test.ts");
      const text = readFileSync(file, "utf8");
      for (const pattern of FORBIDDEN) {
        if (isTest && pattern.source.includes("Bun\\.")) continue;
        if (pattern.test(text)) offenders.push(`${relative(ROOT, file)}: ${pattern.source}`);
      }
    }
    // This file names the patterns, so it is left out.
    expect(offenders.filter((o) => !o.startsWith("boundaries.test.ts"))).toEqual([]);
  });

  test("package.json lists no store or engine package", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "..", "package.json"), "utf8")) as {
      dependencies: Record<string, string>;
    };
    const names = Object.keys(pkg.dependencies);
    expect(names.filter((n) => /@kivobot\/(store|engine-(claude|codex|acp))/.test(n))).toEqual([]);
  });
});

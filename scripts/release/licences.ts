// The third-party licences of what ships in KivoBot.app (T56):
// - JavaScript: the runtime dependencies of the daemon and the web app, followed through the
//   workspace packages. Dev dependencies do not ship. A package the bundler dropped may still be
//   listed, so the list can be a little longer than what ships, never shorter.
// - Rust: the window's crates for this Mac's target, normal edges only, no proc macros and no
//   build scripts (those run at build time and do not ship).
// - Bun itself, which is inside the compiled daemon.

import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";

export interface Licensed {
  kind: "npm" | "crate" | "runtime";
  name: string;
  version: string;
  licence: string;
}

interface PackageJson {
  name?: string;
  version?: string;
  license?: string | { type?: string };
  licenses?: Array<{ type?: string }>;
  dependencies?: Record<string, string>;
  optionalDependencies?: Record<string, string>;
}

function readPackage(dir: string): PackageJson {
  return JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as PackageJson;
}

export function licenceField(pkg: PackageJson): string {
  if (typeof pkg.license === "string") return pkg.license;
  if (pkg.license?.type) return pkg.license.type;
  const many = (pkg.licenses ?? []).map((l) => l.type).filter(Boolean);
  return many.length > 0 ? many.join(" OR ") : "";
}

/** Node's lookup: <dir>/node_modules/<name>, then each parent folder. */
function resolvePackage(from: string, name: string): string | null {
  let dir = from;
  while (true) {
    const candidate = join(dir, "node_modules", name);
    if (existsSync(join(candidate, "package.json"))) return realpathSync(candidate);
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** Runtime npm dependencies reachable from the given package folders. Our own are skipped. */
export function npmLicences(entries: string[]): { found: Licensed[]; missing: string[] } {
  const seen = new Set<string>();
  const found: Licensed[] = [];
  const missing: string[] = [];
  const queue = entries.map((dir) => realpathSync(dir));
  while (queue.length > 0) {
    const dir = queue.shift() ?? "";
    if (seen.has(dir)) continue;
    seen.add(dir);
    const pkg = readPackage(dir);
    if (!pkg.name?.startsWith("@kivobot/") && pkg.name !== "kivobot") {
      found.push({
        kind: "npm",
        name: pkg.name ?? dir,
        version: pkg.version ?? "?",
        licence: licenceField(pkg),
      });
    }
    const optional = Object.keys(pkg.optionalDependencies ?? {});
    for (const dep of [...Object.keys(pkg.dependencies ?? {}), ...optional]) {
      const at = resolvePackage(dir, dep);
      if (at) queue.push(at);
      else if (!optional.includes(dep)) missing.push(`${dep} (needed by ${pkg.name})`);
    }
  }
  return { found, missing };
}

/** Parses `cargo tree --prefix none -f "{p}\t{l}"`. Our own crates (with a path) are skipped. */
export function parseCargoTree(out: string): Licensed[] {
  const byKey = new Map<string, Licensed>();
  for (const line of out.split("\n")) {
    const [package_, licence = ""] = line.split("\t");
    const m = package_?.match(/^(\S+) v(\S+)(.*)$/);
    if (!m) continue;
    const [, name = "", version = "", rest = ""] = m;
    if (rest.includes("(/")) continue;
    byKey.set(`${name}@${version}`, {
      kind: "crate",
      name,
      version,
      licence: licence.replace(/\s*\(\*\)\s*$/, "").trim(),
    });
  }
  return [...byKey.values()];
}

export function cargoLicences(manifest: string, cargoBin: string): Licensed[] {
  const out = Bun.spawnSync(
    [
      join(cargoBin, "cargo"),
      "tree",
      "--manifest-path",
      manifest,
      "--package",
      "kivobot-desktop",
      "--edges",
      "normal,no-proc-macro",
      "--target",
      "aarch64-apple-darwin",
      "--prefix",
      "none",
      // No network: the lock file and the local cache only.
      "--frozen",
      "--format",
      "{p}\t{l}",
    ],
    { stdout: "pipe", stderr: "pipe", env: { ...process.env, PATH: `${cargoBin}:/usr/bin:/bin` } },
  );
  if (out.exitCode !== 0) throw new Error(`cargo tree failed: ${out.stderr.toString().trim()}`);
  return parseCargoTree(out.stdout.toString());
}

const PERMISSIVE = new Set([
  "MIT",
  "MIT-0",
  "Apache-2.0",
  "Apache-2.0 WITH LLVM-exception",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "ISC",
  "0BSD",
  "Zlib",
  "Unlicense",
  "CC0-1.0",
  "BSL-1.0",
  "Unicode-3.0",
  "Unicode-DFS-2016",
  "BlueOak-1.0.0",
  "Python-2.0",
  "WTFPL",
]);
/** Fine to ship unchanged, with the notice; changes to those files would have to be shared. */
const WEAK_COPYLEFT = new Set(["MPL-2.0", "LGPL-2.1", "LGPL-2.1-only", "LGPL-3.0"]);

export type Verdict = "ok" | "note" | "check";

const RANK = { ok: 0, note: 1, check: 2 } as const;
const worse = (a: Verdict, b: Verdict): Verdict => (RANK[a] >= RANK[b] ? a : b);
const better = (a: Verdict, b: Verdict): Verdict => (RANK[a] <= RANK[b] ? a : b);

/**
 * ok: permissive. note: weak copyleft. check: unknown, missing, or strong copyleft.
 *
 * Reads an SPDX expression with its brackets: "A OR B" takes the best one, "A AND B" the
 * worst one, AND binds tighter than OR, and "A WITH exception" is one licence. A slash is an
 * old OR. Anything it cannot read is "check".
 */
export function judge(expression: string): Verdict {
  const tokens = expression.replaceAll("/", " OR ").match(/[()]|[^\s()]+/g) ?? [];
  if (tokens.length === 0) return "check";
  let at = 0;
  const isWord = (t: string | undefined): t is string =>
    t !== undefined && !["(", ")", "AND", "OR", "WITH"].includes(t);

  // Each part returns null when the expression is not well formed.
  const one = (): Verdict | null => {
    const token = tokens[at];
    if (token === "(") {
      at++;
      const inside = either();
      if (inside === null || tokens[at] !== ")") return null;
      at++;
      return inside;
    }
    if (!isWord(token)) return null;
    at++;
    let id = token;
    if (tokens[at] === "WITH") {
      const exception = tokens[at + 1];
      if (!isWord(exception)) return null;
      id = `${token} WITH ${exception}`;
      at += 2;
    }
    return PERMISSIVE.has(id) ? "ok" : WEAK_COPYLEFT.has(id) ? "note" : "check";
  };
  const all = (): Verdict | null => {
    let verdict = one();
    while (verdict !== null && tokens[at] === "AND") {
      at++;
      const next = one();
      verdict = next === null ? null : worse(verdict, next);
    }
    return verdict;
  };
  const either = (): Verdict | null => {
    let verdict = all();
    while (verdict !== null && tokens[at] === "OR") {
      at++;
      const next = all();
      verdict = next === null ? null : better(verdict, next);
    }
    return verdict;
  };

  const verdict = either();
  return verdict === null || at !== tokens.length ? "check" : verdict;
}

/**
 * Packages whose licence field is not an open-source licence, read by a person. The key is
 * the name and the exact version that was read: a new version has to be read again. Each stays
 * listed in the report. Add one only with the reason.
 */
export const LICENCE_EXCEPTIONS: Record<string, string> = {
  "@anthropic-ai/claude-agent-sdk@0.3.330":
    "Anthropic's own terms (its README). The daemon uses it to run the user's own Claude Code.",
  "@anthropic-ai/claude-agent-sdk-darwin-arm64@0.3.330":
    "Anthropic's own terms (its LICENSE.md). An optional part of the SDK above; listed because the SDK names it.",
};

/**
 * Sorts the list: `excepted` have a reviewed exception for this name and version, `toCheck`
 * need a person (unknown, missing or strong copyleft, with no exception), `notes` are weak
 * copyleft.
 */
export function sortLicences(
  all: Licensed[],
  exceptions: Record<string, string> = LICENCE_EXCEPTIONS,
): { excepted: Licensed[]; toCheck: Licensed[]; notes: Licensed[] } {
  const reviewed = (p: Licensed) => exceptions[`${p.name}@${p.version}`] !== undefined;
  return {
    excepted: all.filter((p) => judge(p.licence) === "check" && reviewed(p)),
    toCheck: all.filter((p) => judge(p.licence) === "check" && !reviewed(p)),
    notes: all.filter((p) => judge(p.licence) === "note"),
  };
}

export function licencesMarkdown(all: Licensed[], heading: string): string {
  const groups = new Map<string, Licensed[]>();
  for (const item of all) {
    const key = item.licence || "(none given)";
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const lines = [`# ${heading}`, "", `${all.length} packages.`, ""];
  for (const [licence, items] of [...groups].sort((a, b) => b[1].length - a[1].length)) {
    lines.push(`## ${licence} (${items.length}, ${judge(licence)})`, "");
    for (const item of items.sort((a, b) => a.name.localeCompare(b.name))) {
      lines.push(`- ${item.name} ${item.version} (${item.kind})`);
    }
    lines.push("");
  }
  return lines.join("\n");
}

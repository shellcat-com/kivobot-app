// Files that must never ship in KivoBot.app or the DMG (T56): settings and secrets, dev data,
// keys, the update private key, and test files. Checked by name and, for keys, by content.

import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

export interface Hit {
  path: string;
  reason: string;
}

/** Rules on one file or folder name. The first that matches gives the reason. */
const NAME_RULES: Array<{ test: (name: string) => boolean; reason: string }> = [
  { test: (n) => n === ".env" || n.startsWith(".env."), reason: "an .env file" },
  {
    test: (n) => [".kivobot-dev", ".kivobot-build", ".kivobot-release"].includes(n),
    reason: "a KivoBot dev or release folder",
  },
  { test: (n) => n === ".git" || n === ".npmrc" || n === ".netrc", reason: "repo or login files" },
  { test: (n) => n === "bunfig.toml" || n === ".bunfig.toml", reason: "a Bun settings file" },
  {
    test: (n) => /\.(pem|key|p8|p12|pfx|keystore|jks|mobileprovision)$/i.test(n),
    reason: "a key or certificate file",
  },
  { test: (n) => /^id_(rsa|dsa|ecdsa|ed25519)/.test(n), reason: "an SSH key" },
  {
    test: (n) =>
      ["fixtures", "__fixtures__", "__tests__", "test-results", "playwright-report"].includes(n),
    reason: "test files",
  },
  { test: (n) => /\.(test|spec|e2e)\.[cm]?[jt]sx?$/.test(n), reason: "a test file" },
  {
    // A database, or the journal, write-ahead log or shared memory file SQLite keeps next to
    // one. The Mac's file system ignores case, so the rule does too.
    test: (n) =>
      /\.(db|sqlite|sqlite3)(-journal|-wal|-shm)?$/i.test(n) ||
      /-(journal|wal|shm)$/i.test(n) ||
      n.toLowerCase() === "kivobotd.json",
    reason: "KivoBot data",
  },
  { test: (n) => /\.log$/i.test(n), reason: "a log file" },
];

/**
 * A private key in PEM form: any "-----BEGIN ... PRIVATE KEY-----" header (PKCS#8, encrypted,
 * RSA, EC, DSA, OpenSSH, PGP), then a line break, real or written as \n in a JSON string,
 * then any "Proc-Type:" and "DEK-Info:" lines of the old encrypted form, then the start of a
 * real body. A code template that builds a PEM has no body after the header, so it is not a key.
 */
const LINE_BREAK = String.raw`(?:\r?\n|\\r\\n|\\n)`;
const PEM_KEY = new RegExp(
  String.raw`-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----[ \t]*${LINE_BREAK}` +
    String.raw`(?:[A-Za-z][A-Za-z-]*:[^\r\n\\]*${LINE_BREAK})*` +
    String.raw`(?:[ \t]*${LINE_BREAK})*[A-Za-z0-9+/=]{32}`,
);

/**
 * The Tauri updater's secret key. minisign writes "untrusted comment: ... secret key"; the
 * Tauri signer stores that text in base64, so its start is fixed too.
 */
const UPDATE_KEY_MARKERS = [
  "encrypted secret key",
  // The program names are spliced in so this file never reads as a key itself (T57's scan).
  Buffer.from(`untrusted comment: ${"rsign"} encrypted secret key`).toString("base64").slice(0, 40),
  Buffer.from(`untrusted comment: ${"minisign"} encrypted secret key`)
    .toString("base64")
    .slice(0, 40),
];

/** Reason a file's content must not ship, or null. `home` is the builder's home folder. */
export function contentReason(bytes: Buffer, home: string | null): string | null {
  const text = bytes.toString("latin1");
  if (PEM_KEY.test(text)) return "holds a private key";
  if (UPDATE_KEY_MARKERS.some((m) => text.includes(m))) return "holds an update signing key";
  if (home && namesFolder(text, home)) return "names the builder's home folder";
  return null;
}

/**
 * True when the text names this folder, with or without a slash after it. A longer name that
 * only starts the same way (/Users/sam in /Users/samuel) does not count.
 */
function namesFolder(text: string, folder: string): boolean {
  const path = folder.replace(/\/+$/, "");
  if (path.length < 2) return false;
  for (let at = text.indexOf(path); at !== -1; at = text.indexOf(path, at + 1)) {
    const next = text[at + path.length];
    if (next === undefined || !/[A-Za-z0-9._-]/.test(next)) return true;
  }
  return false;
}

export function nameReason(name: string): string | null {
  return NAME_RULES.find((rule) => rule.test(name))?.reason ?? null;
}

/** Walks `root` (symlinks are not followed) and returns every file or folder that must not ship. */
export function scanBundle(root: string, home: string | null): { hits: Hit[]; files: number } {
  const hits: Hit[] = [];
  let files = 0;
  const walk = (dir: string) => {
    for (const name of readdirSync(dir).sort()) {
      const path = join(dir, name);
      const rel = relative(root, path);
      const byName = nameReason(name);
      if (byName) hits.push({ path: rel, reason: byName });
      const info = lstatSync(path);
      if (info.isSymbolicLink()) continue;
      if (info.isDirectory()) {
        walk(path);
        continue;
      }
      files++;
      const byContent = contentReason(readFileSync(path), home);
      if (byContent) hits.push({ path: rel, reason: byContent });
    }
  };
  walk(root);
  return { hits, files };
}

/** Everything the top level of the DMG may hold. .fseventsd is written by macOS itself. */
export const DMG_ROOT_ALLOWED: ReadonlySet<string> = new Set([
  "Applications",
  "KivoBot.app",
  "Read me first.txt",
  ".VolumeIcon.icns",
  ".background",
  ".fseventsd",
]);

/**
 * Scans a mounted DMG from its top: anything at the top level that is not on the list is a
 * hit, and every file in the volume gets the same name and content rules as the app.
 */
export function scanDmgRoot(
  mountPoint: string,
  home: string | null,
): { hits: Hit[]; files: number } {
  const extra: Hit[] = readdirSync(mountPoint)
    .sort()
    .filter((name) => !DMG_ROOT_ALLOWED.has(name))
    .map((name) => ({ path: name, reason: "not expected at the top of the DMG" }));
  const { hits, files } = scanBundle(mountPoint, home);
  return { hits: [...extra, ...hits], files };
}

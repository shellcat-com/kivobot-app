// `bun run update:feed`: makes a signed update bundle and its `latest.json` feed for one
// built KivoBot.app (T57). It never uploads anything: it writes two files into a folder, and
// whoever hosts releases puts that folder at the update address.
//
//   bun run update:feed --base-url https://releases.example.com/kivobot/ [--app <KivoBot.app>]
//     [--out <folder>] [--notes "What changed"]
//
// The version comes from the app's Info.plist. The bundle is `KivoBot_<version>_aarch64.app.tar.gz`
// (the app folder, as Tauri's updater expects it), signed with the private key in
// ~/.kivobot-release/ and bound to that version, so a feed that names another version is
// refused by the app. The key's password comes from the macOS Keychain and reaches the signer
// in its environment only.
//
// The script refuses an app that is not the real one (another identifier than
// app.kivobot.desktop), an app whose updater config has an address that is not https or sets a
// `dangerous…` switch, an app that trusts another public key, an app that holds a private key,
// an app whose signature does not verify, and a base address that is not https (plain http
// only to 127.0.0.1 or localhost). So a test build never gets a signature from the real key.

import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { APP_PATH } from "./app-build";
import {
  filesWithPrivateKey,
  KEYCHAIN_ACCOUNT,
  KEYCHAIN_SERVICE,
  keyPaths,
  readPassword,
} from "./release-key";
import { desktopDir, repoRoot } from "./tauri";

/** The platform key Tauri's updater looks for on an Apple silicon Mac. */
export const PLATFORM = "darwin-aarch64";

export interface Feed {
  version: string;
  notes: string;
  pub_date: string;
  platforms: Record<string, { signature: string; url: string }>;
}

/** https anywhere; plain http only to this Mac. The app holds the same rule. */
export function baseUrlAllowed(raw: string): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol === "https:") return url.hostname !== "";
  return url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
}

export function bundleName(version: string): string {
  return `KivoBot_${version}_aarch64.app.tar.gz`;
}

export function feedFor(opts: {
  version: string;
  signature: string;
  baseUrl: string;
  notes?: string;
  date?: Date;
}): Feed {
  const base = opts.baseUrl.endsWith("/") ? opts.baseUrl : `${opts.baseUrl}/`;
  return {
    version: opts.version,
    notes: opts.notes ?? "",
    pub_date: (opts.date ?? new Date()).toISOString().replace(/\.\d{3}Z$/, "Z"),
    platforms: {
      [PLATFORM]: {
        signature: opts.signature.trim(),
        url: new URL(bundleName(opts.version), base).href,
      },
    },
  };
}

export function appVersion(app: string): string {
  const out = Bun.spawnSync([
    "/usr/bin/plutil",
    "-extract",
    "CFBundleShortVersionString",
    "raw",
    join(app, "Contents", "Info.plist"),
  ]);
  const version = out.stdout.toString().trim();
  if (out.exitCode !== 0 || !/^\d+\.\d+\.\d+(?:[-+][\w.-]+)?$/.test(version)) {
    throw new Error(`No version in ${app}/Contents/Info.plist.`);
  }
  return version;
}

/** The real app's identifier. A feed is only ever made for it. */
export const REAL_IDENTIFIER = "app.kivobot.desktop";

/** What a built app says about itself: `Contents/MacOS/kivobot --kivobot-updater-config`. */
export interface AppConfig {
  identifier: string;
  updater: {
    pubkey?: unknown;
    endpoints?: unknown;
    requireSignedVersion?: unknown;
    [key: string]: unknown;
  } | null;
}

/**
 * Why this app must not get a signed feed, if anything. A test build has its own identifier,
 * a plain http update address, and the switch that lets the updater use it. A signature from
 * the real key on such a build would be a signed bundle that real apps accept.
 */
export function appProblems(config: AppConfig, signingPublicKey?: string): string[] {
  const problems: string[] = [];
  if (config.identifier !== REAL_IDENTIFIER) {
    problems.push(`its identifier is ${config.identifier}, not ${REAL_IDENTIFIER}`);
  }
  const updater = config.updater;
  if (!updater) return [...problems, "it has no updater config"];
  for (const name of Object.keys(updater)) {
    if (/^dangerous/i.test(name) && updater[name] !== false) {
      problems.push(`its updater config sets ${name}`);
    }
  }
  const listed = updater.endpoints ?? [];
  for (const endpoint of Array.isArray(listed) ? listed : [listed]) {
    if (!URL.canParse(String(endpoint)) || new URL(String(endpoint)).protocol !== "https:") {
      problems.push(`its update address is not https: ${String(endpoint)}`);
    }
  }
  if (updater.requireSignedVersion !== true) {
    problems.push("its updater config does not set requireSignedVersion");
  }
  if (signingPublicKey !== undefined && updater.pubkey !== signingPublicKey.trim()) {
    problems.push("it trusts another public key than the one that pairs with the signing key");
  }
  return problems;
}

/**
 * Asks the built app for its identifier and updater config. The app prints them and exits,
 * without a window or a daemon. They are compiled into the program, so the program is the one
 * place that knows them.
 */
export function appConfig(app: string): AppConfig {
  const exe = join(app, "Contents", "MacOS", "kivobot");
  const asked = Bun.spawnSync([exe, "--kivobot-updater-config"], {
    env: { HOME: process.env.HOME ?? "", PATH: "/usr/bin:/bin" },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: 10_000,
  });
  try {
    if (asked.exitCode !== 0) throw new Error(`exit ${asked.exitCode}`);
    const config = JSON.parse(asked.stdout.toString()) as AppConfig;
    if (typeof config.identifier !== "string") throw new Error("no identifier");
    return config;
  } catch {
    throw new Error(`The app did not say what its updater config is: ${app}`);
  }
}

/**
 * Signs `file` with the private key, bound to `version`. Writes `<file>.sig`; returns it. The
 * key's password goes to the signer in TAURI_SIGNING_PRIVATE_KEY_PASSWORD, set for that one
 * child process only.
 */
export function signFile(file: string, version: string, privateKey: string, password = ""): string {
  // The CLI's output is kept, not printed: it is not needed, and a key must never show.
  const signed = Bun.spawnSync(
    ["bunx", "tauri", "signer", "sign", "-f", privateKey, "--app-version", version, file],
    {
      cwd: desktopDir,
      env: { ...process.env, CI: "true", TAURI_SIGNING_PRIVATE_KEY_PASSWORD: password },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    },
  );
  const sig = `${file}.sig`;
  if (signed.exitCode !== 0 || !existsSync(sig)) {
    throw new Error(`Signing ${basename(file)} failed (exit ${signed.exitCode}).`);
  }
  return readFileSync(sig, "utf8");
}

/** Packs the app the way Tauri's updater unpacks it: one `KivoBot.app/` folder, gzipped. */
export function packApp(app: string, out: string): void {
  const packed = Bun.spawnSync(
    [
      "/usr/bin/tar",
      "--no-mac-metadata",
      "--no-xattrs",
      "-czf",
      out,
      "-C",
      dirname(app),
      basename(app),
    ],
    { env: { ...process.env, COPYFILE_DISABLE: "1" }, stdout: "pipe", stderr: "pipe" },
  );
  if (packed.exitCode !== 0) throw new Error(`tar failed: ${packed.stderr.toString().trim()}`);
}

export function makeFeed(opts: {
  app: string;
  outDir: string;
  baseUrl: string;
  notes?: string;
  /** Another key than the real one. Then `password` is its password (none when left out). */
  privateKey?: string;
  password?: string;
}): { feed: Feed; bundle: string; feedFile: string } {
  if (!baseUrlAllowed(opts.baseUrl)) {
    throw new Error(`The base address must be https (or http to 127.0.0.1): ${opts.baseUrl}`);
  }
  const app = resolve(opts.app);
  if (basename(app) !== "KivoBot.app" || !existsSync(join(app, "Contents", "Info.plist"))) {
    throw new Error(`Not a KivoBot.app: ${app}`);
  }
  const privateKey = opts.privateKey ?? keyPaths().privateKey;
  if (!existsSync(privateKey)) {
    throw new Error(`No private key at ${privateKey}. Run bun run update:key first.`);
  }
  // The scan finds any private key by its shape, and the signing key by its exact text too.
  const leaks = filesWithPrivateKey(app, readFileSync(privateKey, "utf8"));
  if (leaks.length > 0) throw new Error(`The app holds a private key: ${leaks.join(", ")}`);
  const verify = Bun.spawnSync(["/usr/bin/codesign", "--verify", "--deep", "--strict", app]);
  if (verify.exitCode !== 0) {
    throw new Error(`The app's signature does not verify: ${verify.stderr.toString().trim()}`);
  }
  const publicKeyFile = `${privateKey}.pub`;
  const publicKey = existsSync(publicKeyFile) ? readFileSync(publicKeyFile, "utf8") : undefined;
  const problems = appProblems(appConfig(app), publicKey);
  if (problems.length > 0) {
    throw new Error(`This app must not get a signed feed: ${problems.join("; ")}.`);
  }
  // The real key's password is in the Keychain. It is read here and handed to the signer.
  const password = opts.privateKey === undefined ? readPassword() : (opts.password ?? "");
  if (password === undefined) {
    throw new Error(
      `The Keychain has no password for the update key (service ${KEYCHAIN_SERVICE}, account ${KEYCHAIN_ACCOUNT}).`,
    );
  }
  const version = appVersion(app);
  mkdirSync(opts.outDir, { recursive: true });
  const bundle = join(opts.outDir, bundleName(version));
  rmSync(bundle, { force: true });
  rmSync(`${bundle}.sig`, { force: true });
  packApp(app, bundle);
  const signature = signFile(bundle, version, privateKey, password);
  const feed = feedFor({ version, signature, baseUrl: opts.baseUrl, notes: opts.notes });
  const feedFile = join(opts.outDir, "latest.json");
  writeFileSync(feedFile, `${JSON.stringify(feed, null, 2)}\n`);
  return { feed, bundle, feedFile };
}

if (import.meta.main) {
  const option = (name: string): string | undefined => {
    const at = process.argv.indexOf(name);
    return at === -1 ? undefined : process.argv[at + 1];
  };
  const baseUrl = option("--base-url");
  if (!baseUrl) {
    console.error("Give the address the files will be served from: --base-url https://…/");
    process.exit(1);
  }
  const outDir = resolve(option("--out") ?? join(repoRoot, ".kivobot-build", "update-feed"));
  try {
    const made = makeFeed({
      app: option("--app") ?? APP_PATH,
      outDir,
      baseUrl,
      notes: option("--notes"),
    });
    const size = (statSync(made.bundle).size / 1024 / 1024).toFixed(1);
    console.log(`Version ${made.feed.version}`);
    console.log(`Bundle:    ${made.bundle} (${size} MB), signature ${made.bundle}.sig`);
    console.log(`Feed:      ${made.feedFile}`);
    console.log(`Bundle URL: ${made.feed.platforms[PLATFORM]?.url}`);
    console.log("Nothing was uploaded.");
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

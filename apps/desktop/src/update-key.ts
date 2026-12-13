// `bun run update:key`: makes the update signing key pair, once, in ~/.kivobot-release/
// (T57). The folder gets mode 0700 and the private key 0600. The key is encrypted with a new
// random password, and the password goes into the macOS Keychain as a generic password
// (service app.kivobot.release, account updater-key). `update:feed` reads it from there. This
// script never prints the private key or the password. It prints the public key, which goes
// in tauri.conf.json under plugins.updater.pubkey.
//
// It never replaces a key that exists: apps already out there trust only that key.
// `--rotate` starts over on purpose: it moves the old pair to
// ~/.kivobot-release/retired-<date>/ (same modes), makes a new pair, and replaces the
// password in the Keychain. Apps built with the old public key take no update from the new key.
//
// For tests: --dir <folder> with --service <Keychain service>. A test folder never uses the
// real Keychain item.

import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  generateKey,
  KEYCHAIN_ACCOUNT,
  KEYCHAIN_SERVICE,
  keyModeProblems,
  keyPaths,
  newPassword,
  RELEASE_DIR,
  readPassword,
  retireKey,
  storePassword,
} from "./release-key";
import { desktopDir, repoRoot } from "./tauri";
import { signFile } from "./update-feed";

function option(name: string): string | null {
  const at = process.argv.indexOf(name);
  return at === -1 ? null : (process.argv[at + 1] ?? null);
}
function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

const dir = option("--dir") ?? RELEASE_DIR;
if (dir.startsWith(repoRoot)) fail(`The key folder must be outside the repository: ${dir}`);
const service = option("--service") ?? (dir === RELEASE_DIR ? KEYCHAIN_SERVICE : null);
if (service === null) fail("A test folder needs its own Keychain service: --service <name>");
if ((dir === RELEASE_DIR) !== (service === KEYCHAIN_SERVICE)) {
  fail(`Only ${RELEASE_DIR} uses the Keychain service ${KEYCHAIN_SERVICE}.`);
}
const rotate = process.argv.includes("--rotate");
const paths = keyPaths(dir);

function tighten(): void {
  chmodSync(dir, 0o700);
  if (existsSync(paths.privateKey)) chmodSync(paths.privateKey, 0o600);
  if (existsSync(paths.publicKey)) chmodSync(paths.publicKey, 0o644);
}

/** True when the key and this password sign a file. Proves the pair before it is relied on. */
function signs(password: string): boolean {
  const scratch = mkdtempSync(join(tmpdir(), "kivobot-key-proof-"));
  try {
    const file = join(scratch, "proof.bin");
    writeFileSync(file, "proof");
    return signFile(file, "0.0.0", paths.privateKey, password).length > 0;
  } catch {
    return false;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (existsSync(paths.privateKey) && !rotate) {
  tighten();
  console.log(`An update key already exists: ${paths.privateKey}. It was not replaced.`);
  console.log("To start over on purpose, run it again with --rotate.");
  const password = readPassword(service);
  if (password === undefined) {
    console.log(`The Keychain has no password for it (service ${service}).`);
  } else if (!signs(password)) {
    console.log("The password in the Keychain does not open this key.");
  } else {
    console.log("The Keychain holds its password, and the pair signs.");
  }
} else {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  tighten();
  const retired = rotate ? retireKey(dir) : null;
  if (retired) console.log(`Moved the old key pair to ${retired}.`);
  const password = newPassword();
  const undo = (why: string): never => {
    // Do not leave half a pair behind.
    rmSync(paths.privateKey, { force: true });
    rmSync(paths.publicKey, { force: true });
    fail(
      `${why} Nothing new was kept.${retired ? ` The old pair is still in ${retired}; move it back to keep using it.` : ""}`,
    );
  };
  if (!generateKey(paths.privateKey, password)) undo("Making the key failed.");
  tighten();
  if (!storePassword(password, service)) undo("The Keychain did not take the key's password.");
  if (!signs(password)) undo("The new key did not sign with its password.");
  console.log(`Made the update key pair in ${dir}.`);
  console.log(
    `Its password is in the Keychain: service ${service}, account ${KEYCHAIN_ACCOUNT}. It was not printed.`,
  );
}

const problems = keyModeProblems(dir);
if (problems.length > 0) fail(problems.join("\n"));
const publicKey = readFileSync(paths.publicKey, "utf8").trim();
console.log(`Private key: ${paths.privateKey} (mode 600, folder mode 700). Keep it secret.`);
console.log(`Public key:  ${paths.publicKey}`);
console.log(`\nThe public key for plugins.updater.pubkey in tauri.conf.json:\n${publicKey}`);

const config = JSON.parse(
  readFileSync(join(desktopDir, "src-tauri", "tauri.conf.json"), "utf8"),
) as { plugins?: { updater?: { pubkey?: string } } };
const inConfig = config.plugins?.updater?.pubkey;
console.log(
  inConfig === publicKey
    ? "\ntauri.conf.json already has this public key."
    : "\ntauri.conf.json has a different public key. Put this one there before you build.",
);

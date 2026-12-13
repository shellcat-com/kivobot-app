// The update signing key (T57). The app checks every update against a public key in its
// config; the matching private key signs the update bundles. The private key lives only in
// ~/.kivobot-release/ (folder mode 0700, key mode 0600) and never in the repository or the
// app. It is encrypted with a random password that lives only in the macOS Keychain. This file
// says where the keys are, makes and retires them, keeps the password, and finds a private key
// where it must not be.
// release-key.test.ts runs the scan over the repository on every `bun run check`.

import { randomBytes } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

/** The folder for release secrets. Outside every repository on purpose. */
export const RELEASE_DIR = join(homedir(), ".kivobot-release");
export const PRIVATE_KEY_NAME = "kivobot-updater.key";
export const PUBLIC_KEY_NAME = `${PRIVATE_KEY_NAME}.pub`;

export function keyPaths(dir = RELEASE_DIR) {
  return {
    dir,
    privateKey: join(dir, PRIVATE_KEY_NAME),
    publicKey: join(dir, PUBLIC_KEY_NAME),
  };
}

/**
 * A Tauri signing key file is base64 of minisign text. A private key's first line is an
 * untrusted comment that names an rsign "encrypted secret key"; a public key's names a
 * "public key", and a signature's says it is a "signature from tauri secret key".
 */
const SECRET_LINE = /untrusted comment: (rsign|minisign) (encrypted )?secret key/i;
/** Long base64 runs, which is how the key sits inside a file. */
const BASE64_RUN = /[A-Za-z0-9+/]{80,}={0,2}/g;

/** True when this text holds a private signing key, plain or base64. */
export function holdsPrivateKey(text: string, knownKey?: string): boolean {
  if (SECRET_LINE.test(text)) return true;
  const known = knownKey?.trim();
  if (known && known.length >= 40 && text.includes(known)) return true;
  for (const run of text.match(BASE64_RUN) ?? []) {
    let decoded: string;
    try {
      decoded = Buffer.from(run, "base64").toString("latin1");
    } catch {
      continue;
    }
    if (SECRET_LINE.test(decoded)) return true;
  }
  return false;
}

/** The private key's text, when this Mac has one. Never printed. */
export function knownPrivateKey(dir = RELEASE_DIR): string | undefined {
  const { privateKey } = keyPaths(dir);
  return existsSync(privateKey) ? readFileSync(privateKey, "utf8") : undefined;
}

const SKIP_BYTES = 20 * 1024 * 1024;

/** Every file under `root` (an app bundle or a folder) that holds a private signing key. */
export function filesWithPrivateKey(root: string, knownKey = knownPrivateKey()): string[] {
  const found: string[] = [];
  const walk = (path: string) => {
    const info = statSync(path, { throwIfNoEntry: false });
    if (!info || info.isSymbolicLink()) return;
    if (info.isDirectory()) {
      for (const name of readdirSync(path)) walk(join(path, name));
      return;
    }
    if (!info.isFile() || info.size > SKIP_BYTES) return;
    if (holdsPrivateKey(readFileSync(path).toString("latin1"), knownKey)) found.push(path);
  };
  walk(root);
  return found;
}

/** What is wrong with the folder and key modes, if anything. Retired keys count too. */
export function keyModeProblems(dir = RELEASE_DIR): string[] {
  const problems: string[] = [];
  const check = (folderPath: string) => {
    const folder = statSync(folderPath, { throwIfNoEntry: false });
    if (folder && (folder.mode & 0o777) !== 0o700) {
      problems.push(`${folderPath} has mode ${(folder.mode & 0o777).toString(8)}, not 700`);
    }
    const privateKey = join(folderPath, PRIVATE_KEY_NAME);
    const key = statSync(privateKey, { throwIfNoEntry: false });
    if (key && (key.mode & 0o777) !== 0o600) {
      problems.push(`${privateKey} has mode ${(key.mode & 0o777).toString(8)}, not 600`);
    }
  };
  check(dir);
  if (existsSync(dir)) {
    for (const name of readdirSync(dir)) {
      if (name.startsWith(RETIRED_PREFIX)) check(join(dir, name));
    }
  }
  return problems;
}

const RETIRED_PREFIX = "retired-";

/**
 * Moves the key pair in `dir` into `dir/retired-<date>/` (folder mode 700, key mode 600), so
 * a new pair can be made. Returns the folder, or null when there was no key. A retired key
 * signs nothing the app trusts once the new public key is in the app's config.
 */
export function retireKey(dir = RELEASE_DIR, date = new Date()): string | null {
  const paths = keyPaths(dir);
  if (!existsSync(paths.privateKey)) return null;
  const day = date.toISOString().slice(0, 10);
  let folder = join(dir, `${RETIRED_PREFIX}${day}`);
  for (let n = 2; existsSync(folder); n += 1) folder = join(dir, `${RETIRED_PREFIX}${day}-${n}`);
  mkdirSync(folder, { mode: 0o700 });
  chmodSync(folder, 0o700);
  renameSync(paths.privateKey, join(folder, PRIVATE_KEY_NAME));
  chmodSync(join(folder, PRIVATE_KEY_NAME), 0o600);
  if (existsSync(paths.publicKey)) {
    renameSync(paths.publicKey, join(folder, PUBLIC_KEY_NAME));
    chmodSync(join(folder, PUBLIC_KEY_NAME), 0o644);
  }
  return folder;
}

// --- the key's password ---------------------------------------------------------------------
//
// The private key is encrypted with a random password. The password is a generic password in
// the macOS Keychain, so the key file alone (a backup, a copied folder) signs nothing.

/** The Keychain item that holds the real key's password. */
export const KEYCHAIN_SERVICE = "app.kivobot.release";
export const KEYCHAIN_ACCOUNT = "updater-key";

const SECURITY = "/usr/bin/security";
/** What a password and a service name may hold, so neither can break a `security` command. */
const PASSWORD_SHAPE = /^[A-Za-z0-9_-]{20,}$/;
const SERVICE_SHAPE = /^[a-z0-9.-]+$/;

/** A new random password: 32 random bytes as base64url. */
export function newPassword(): string {
  return randomBytes(32).toString("base64url");
}

/** The line `security -i` reads to add or replace the password. Never printed. */
export function addPasswordCommand(password: string, service: string): string {
  if (!PASSWORD_SHAPE.test(password)) throw new Error("The password has an unexpected shape.");
  if (!SERVICE_SHAPE.test(service)) throw new Error(`Not a Keychain service name: ${service}`);
  return `add-generic-password -U -s ${service} -a ${KEYCHAIN_ACCOUNT} -l "KivoBot update key password" -w ${password}\n`;
}

/**
 * Stores the password in the login Keychain. It goes to `security -i` on stdin, so it is never
 * in a command line that `ps` shows. Returns false when the Keychain did not take it.
 */
export function storePassword(password: string, service = KEYCHAIN_SERVICE): boolean {
  const added = Bun.spawnSync([SECURITY, "-i"], {
    stdin: Buffer.from(addPasswordCommand(password, service)),
    stdout: "pipe",
    stderr: "pipe",
  });
  return added.exitCode === 0 && readPassword(service) === password;
}

/** The password from the Keychain, or undefined when there is none. Never printed. */
export function readPassword(service = KEYCHAIN_SERVICE): string | undefined {
  if (!SERVICE_SHAPE.test(service)) throw new Error(`Not a Keychain service name: ${service}`);
  const found = Bun.spawnSync(
    [SECURITY, "find-generic-password", "-s", service, "-a", KEYCHAIN_ACCOUNT, "-w"],
    { stdin: "ignore", stdout: "pipe", stderr: "pipe" },
  );
  const password = found.stdout.toString().replace(/\n$/, "");
  return found.exitCode === 0 && password !== "" ? password : undefined;
}

/** Tests: removes a test password. It refuses the real one. */
export function deleteTestPassword(service: string): void {
  if (service === KEYCHAIN_SERVICE || !SERVICE_SHAPE.test(service)) {
    throw new Error(`Not a test Keychain service: ${service}`);
  }
  Bun.spawnSync([SECURITY, "delete-generic-password", "-s", service, "-a", KEYCHAIN_ACCOUNT], {
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
}

/**
 * Makes a key pair at `privateKey` (and `.pub` next to it), encrypted with `password`. The
 * Tauri CLI takes a new key's password only as an argument, which `ps` would show. So
 * keygen-child.ts calls the CLI inside its own process and gets the password and the path
 * through its environment. Its output is kept, not printed.
 */
export function generateKey(privateKey: string, password: string): boolean {
  const made = Bun.spawnSync(["bun", join(import.meta.dir, "keygen-child.ts")], {
    cwd: join(import.meta.dir, ".."),
    env: {
      ...process.env,
      KIVOBOT_KEYGEN_OUT: privateKey,
      KIVOBOT_KEYGEN_PASSWORD: password,
    },
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
  });
  if (made.exitCode !== 0 || !existsSync(privateKey) || !existsSync(`${privateKey}.pub`)) {
    return false;
  }
  chmodSync(privateKey, 0o600);
  chmodSync(`${privateKey}.pub`, 0o644);
  return true;
}

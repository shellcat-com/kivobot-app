import { describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  addPasswordCommand,
  deleteTestPassword,
  filesWithPrivateKey,
  holdsPrivateKey,
  KEYCHAIN_ACCOUNT,
  KEYCHAIN_SERVICE,
  keyModeProblems,
  newPassword,
  PRIVATE_KEY_NAME,
  PUBLIC_KEY_NAME,
  RELEASE_DIR,
  readPassword,
  retireKey,
  storePassword,
} from "./release-key";
import { desktopDir, repoRoot } from "./tauri";

// The update signing key must never reach git or the app (T57).

const b64 = (text: string) => Buffer.from(text).toString("base64");
/** Shaped like a Tauri key file, with made-up key bytes. */
const fakeSecret = b64(
  `untrusted comment: rsign encrypted secret key\n${"RWRTY0Iy".padEnd(212, "A")}\n`,
);
const fakePublic = b64(
  `untrusted comment: minisign public key: 7153DD2103723A19\n${"RWQZ".padEnd(56, "B")}\n`,
);
const fakeSignature = b64(
  `untrusted comment: signature from tauri secret key\n${"RUR".padEnd(100, "C")}\ntrusted comment: timestamp:1\tfile:a\tversion:0.1.1\n${"D".repeat(88)}\n`,
);

describe("holdsPrivateKey", () => {
  test("finds a private key, plain or base64, and not a public key or a signature", () => {
    expect(holdsPrivateKey(fakeSecret)).toBe(true);
    expect(holdsPrivateKey(`{"key": "${fakeSecret}"}`)).toBe(true);
    expect(holdsPrivateKey("untrusted comment: rsign encrypted secret key\nRWRT")).toBe(true);
    expect(holdsPrivateKey(fakePublic)).toBe(false);
    expect(holdsPrivateKey(fakeSignature)).toBe(false);
    expect(holdsPrivateKey("just some text")).toBe(false);
  });

  test("finds the known key's exact text", () => {
    const known = "Zm9vYmFyYmF6cXV4".repeat(4);
    expect(holdsPrivateKey(`x${known}y`, known)).toBe(true);
    expect(holdsPrivateKey("x", known)).toBe(false);
  });

  test("filesWithPrivateKey walks a folder such as an app bundle", () => {
    const dir = mkdtempSync(join(tmpdir(), "kivobot-key-scan-"));
    try {
      mkdirSync(join(dir, "Contents", "Resources"), { recursive: true });
      writeFileSync(join(dir, "Contents", "Resources", "ok.json"), fakePublic);
      writeFileSync(join(dir, "Contents", "Resources", "leak.txt"), fakeSecret);
      expect(filesWithPrivateKey(dir, undefined)).toEqual([
        join(dir, "Contents", "Resources", "leak.txt"),
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the repository", () => {
  test("no file git tracks or would add holds a private signing key", () => {
    const listed = Bun.spawnSync(
      ["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
      { cwd: repoRoot },
    );
    expect(listed.exitCode).toBe(0);
    const files = listed.stdout.toString().split("\0").filter(Boolean);
    expect(files.length).toBeGreaterThan(100);
    const known = (() => {
      try {
        return readFileSync(join(RELEASE_DIR, "kivobot-updater.key"), "utf8");
      } catch {
        return undefined;
      }
    })();
    const leaks = files.filter((file) => {
      if (file === "apps/desktop/src/release-key.test.ts") return false;
      let text: string;
      try {
        text = readFileSync(join(repoRoot, file)).toString("latin1");
      } catch {
        return false;
      }
      return holdsPrivateKey(text, known);
    });
    expect(leaks).toEqual([]);
  });

  test(".gitignore keeps a release folder and key files out", () => {
    const ignored = Bun.spawnSync(
      [
        "git",
        "check-ignore",
        "--no-index",
        ".kivobot-release/kivobot-updater.key",
        "apps/desktop/kivobot-updater.key",
      ],
      { cwd: repoRoot },
    );
    expect(ignored.stdout.toString().trim().split("\n")).toHaveLength(2);
  });

  test("the app config holds a public key only", () => {
    const config = JSON.parse(
      readFileSync(join(desktopDir, "src-tauri", "tauri.conf.json"), "utf8"),
    ) as { plugins: { updater: { pubkey: string; endpoints: string[] } } };
    const decoded = Buffer.from(config.plugins.updater.pubkey, "base64").toString("utf8");
    expect(decoded.startsWith("untrusted comment: minisign public key:")).toBe(true);
    // No update address until the owner hosts releases.
    expect(config.plugins.updater.endpoints).toEqual([]);
  });

  test("the key folder, when this Mac has one, is 700 and the key 600", () => {
    expect(keyModeProblems()).toEqual([]);
  });

  test("the app config trusts this Mac's key, when this Mac has one", () => {
    const publicKey = join(RELEASE_DIR, PUBLIC_KEY_NAME);
    if (!existsSync(publicKey)) return;
    const config = JSON.parse(
      readFileSync(join(desktopDir, "src-tauri", "tauri.conf.json"), "utf8"),
    ) as { plugins: { updater: { pubkey: string } } };
    expect(config.plugins.updater.pubkey).toBe(readFileSync(publicKey, "utf8").trim());
  });
});

describe("retiring a key", () => {
  test("moves the pair into retired-<date>/ with the same modes", () => {
    const dir = mkdtempSync(join(tmpdir(), "kivobot-key-retire-"));
    try {
      expect(retireKey(dir)).toBeNull();
      writeFileSync(join(dir, PRIVATE_KEY_NAME), "old private", { mode: 0o600 });
      writeFileSync(join(dir, PUBLIC_KEY_NAME), "old public", { mode: 0o644 });
      const day = new Date("2026-11-24T09:00:00Z");
      const folder = retireKey(dir, day);
      expect(folder).toBe(join(dir, "retired-2026-11-24"));
      expect(existsSync(join(dir, PRIVATE_KEY_NAME))).toBe(false);
      expect(existsSync(join(dir, PUBLIC_KEY_NAME))).toBe(false);
      const retired = folder ?? "";
      expect(statSync(retired).mode & 0o777).toBe(0o700);
      expect(statSync(join(retired, PRIVATE_KEY_NAME)).mode & 0o777).toBe(0o600);
      expect(statSync(join(retired, PUBLIC_KEY_NAME)).mode & 0o777).toBe(0o644);
      expect(readFileSync(join(retired, PRIVATE_KEY_NAME), "utf8")).toBe("old private");
      // A second key retired the same day gets its own folder; nothing is written over.
      writeFileSync(join(dir, PRIVATE_KEY_NAME), "newer private", { mode: 0o600 });
      expect(retireKey(dir, day)).toBe(join(dir, "retired-2026-11-24-2"));
      expect(readFileSync(join(retired, PRIVATE_KEY_NAME), "utf8")).toBe("old private");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("a retired folder with loose modes is a problem", () => {
    const dir = mkdtempSync(join(tmpdir(), "kivobot-key-modes-"));
    try {
      chmodSync(dir, 0o700);
      mkdirSync(join(dir, "retired-2026-11-24"), { mode: 0o755 });
      chmodSync(join(dir, "retired-2026-11-24"), 0o755);
      writeFileSync(join(dir, "retired-2026-11-24", PRIVATE_KEY_NAME), "x", { mode: 0o644 });
      chmodSync(join(dir, "retired-2026-11-24", PRIVATE_KEY_NAME), 0o644);
      expect(keyModeProblems(dir)).toHaveLength(2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the key's password", () => {
  test("a new password is random and has only characters a command line can hold", () => {
    const one = newPassword();
    expect(one).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(newPassword()).not.toBe(one);
  });

  test("the Keychain command holds the service, the account, and one safe password", () => {
    const password = newPassword();
    expect(addPasswordCommand(password, "app.kivobot.release.test")).toBe(
      `add-generic-password -U -s app.kivobot.release.test -a updater-key -l "KivoBot update key password" -w ${password}\n`,
    );
    expect(KEYCHAIN_SERVICE).toBe("app.kivobot.release");
    expect(KEYCHAIN_ACCOUNT).toBe("updater-key");
    for (const bad of [
      "",
      "short",
      `${password} -x`,
      `${password}\ndelete-keychain`,
      `"${password}"`,
    ]) {
      expect(() => addPasswordCommand(bad, "app.kivobot.release.test")).toThrow();
    }
    expect(() => addPasswordCommand(password, "bad service")).toThrow();
    expect(() => deleteTestPassword(KEYCHAIN_SERVICE)).toThrow();
  });

  // The rest needs a Keychain. A Mac session without one (some remote logins) skips it.
  const keychain =
    Bun.spawnSync(["/usr/bin/security", "show-keychain-info"], { stdout: "pipe", stderr: "pipe" })
      .exitCode === 0;
  const service = `app.kivobot.release.test-${process.pid}`;

  test.skipIf(!keychain)("goes into the Keychain through stdin and comes back", () => {
    try {
      expect(readPassword(service)).toBeUndefined();
      const first = newPassword();
      expect(storePassword(first, service)).toBe(true);
      expect(readPassword(service)).toBe(first);
      const second = newPassword();
      expect(storePassword(second, service)).toBe(true);
      expect(readPassword(service)).toBe(second);
    } finally {
      deleteTestPassword(service);
    }
    expect(readPassword(service)).toBeUndefined();
  });

  test.skipIf(!keychain)(
    "update:key makes a key with a password, and --rotate retires it and makes another",
    () => {
      const dir = mkdtempSync(join(tmpdir(), "kivobot-key-rotate-"));
      const script = join(desktopDir, "src", "update-key.ts");
      const run = (...args: string[]) => {
        const out = Bun.spawnSync(["bun", script, "--dir", dir, ...args], {
          cwd: repoRoot,
          stdout: "pipe",
          stderr: "pipe",
        });
        return { code: out.exitCode, text: `${out.stdout}${out.stderr}` };
      };
      try {
        // A test folder never uses the real Keychain item, and needs one of its own.
        expect(run().code).toBe(1);
        expect(run("--service", KEYCHAIN_SERVICE).code).toBe(1);
        expect(existsSync(join(dir, PRIVATE_KEY_NAME))).toBe(false);

        const made = run("--service", service);
        expect(made.code).toBe(0);
        const firstKey = readFileSync(join(dir, PRIVATE_KEY_NAME), "utf8");
        const firstPublic = readFileSync(join(dir, PUBLIC_KEY_NAME), "utf8");
        const firstPassword = readPassword(service) ?? "";
        expect(firstPassword).toMatch(/^[A-Za-z0-9_-]{43}$/);
        expect(made.text).not.toContain(firstPassword);
        expect(made.text).not.toContain(firstKey.trim());
        expect(made.text).toContain(firstPublic.trim());
        expect(keyModeProblems(dir)).toEqual([]);

        // Without --rotate the key stays.
        const again = run("--service", service);
        expect(again.code).toBe(0);
        expect(again.text).toContain("It was not replaced.");
        expect(readFileSync(join(dir, PRIVATE_KEY_NAME), "utf8")).toBe(firstKey);
        expect(readPassword(service)).toBe(firstPassword);

        const rotated = run("--service", service, "--rotate");
        expect(rotated.code).toBe(0);
        const day = new Date().toISOString().slice(0, 10);
        const retired = join(dir, `retired-${day}`);
        expect(readFileSync(join(retired, PRIVATE_KEY_NAME), "utf8")).toBe(firstKey);
        expect(readFileSync(join(retired, PUBLIC_KEY_NAME), "utf8")).toBe(firstPublic);
        expect(statSync(retired).mode & 0o777).toBe(0o700);
        expect(statSync(join(retired, PRIVATE_KEY_NAME)).mode & 0o777).toBe(0o600);
        const secondKey = readFileSync(join(dir, PRIVATE_KEY_NAME), "utf8");
        const secondPassword = readPassword(service) ?? "";
        expect(secondKey).not.toBe(firstKey);
        expect(readFileSync(join(dir, PUBLIC_KEY_NAME), "utf8")).not.toBe(firstPublic);
        expect(secondPassword).not.toBe(firstPassword);
        expect(rotated.text).not.toContain(secondPassword);
        expect(rotated.text).not.toContain(secondKey.trim());
        expect(keyModeProblems(dir)).toEqual([]);
      } finally {
        deleteTestPassword(service);
        rmSync(dir, { recursive: true, force: true });
      }
    },
    120_000,
  );
});

import { afterEach, describe, expect, test } from "bun:test";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { buildEnv } from "../../apps/desktop/src/app-build";
import { attach, detachAll, detachStale, isMounted } from "../../apps/desktop/src/dmg";
import { withoutSigningEnv } from "../../apps/desktop/src/tauri";
import {
  judge,
  LICENCE_EXCEPTIONS,
  type Licensed,
  licenceField,
  npmLicences,
  parseCargoTree,
  sortLicences,
} from "./licences";
import { contentReason, DMG_ROOT_ALLOWED, nameReason, scanBundle, scanDmgRoot } from "./scan";
import { bump, repoRoot } from "./version-bump";
import {
  bumpChangelog,
  changelogHas,
  checkVersions,
  compareVersions,
  readVersions,
  VERSION_RE,
} from "./versions";

const temps: string[] = [];
function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "kivobot-release-test-"));
  temps.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function write(root: string, file: string, text: string): void {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), text);
}

/** A small repo with every kind of version source. */
function fakeRepo(version = "0.1.0", other = version): string {
  const root = temp();
  write(root, "package.json", `{\n  "name": "kivobot",\n  "version": "${version}"\n}\n`);
  write(
    root,
    "apps/web/package.json",
    `{\n  "name": "@kivobot/web",\n  "version": "${other}"\n}\n`,
  );
  write(
    root,
    "apps/desktop/src-tauri/tauri.conf.json",
    `{\n  "productName": "KivoBot",\n  "version": "${version}"\n}\n`,
  );
  const toml = (name: string) =>
    `[package]\nname = "${name}"\nversion = "${version}"\n\n[dependencies]\nserde = { version = "=1.0.0" }\n`;
  write(root, "apps/desktop/src-tauri/Cargo.toml", toml("kivobot-desktop"));
  write(root, "apps/desktop/src-tauri/launcher/Cargo.toml", toml("kivobot-launcher"));
  write(
    root,
    "apps/desktop/src-tauri/Cargo.lock",
    `[[package]]\nname = "kivobot-desktop"\nversion = "${version}"\n\n[[package]]\nname = "kivobot-launcher"\nversion = "${version}"\n\n[[package]]\nname = "serde"\nversion = "1.0.0"\n`,
  );
  write(
    root,
    "bun.lock",
    `{\n  "workspaces": {\n    "": {\n      "name": "kivobot",\n    },\n    "apps/web": {\n      "name": "@kivobot/web",\n      "version": "${other}",\n    },\n  },\n}\n`,
  );
  write(
    root,
    "CHANGELOG.md",
    "# Changelog\n\n## Unreleased\n\n- A change.\n\n## 0.1.0 (2026-11-24)\n",
  );
  return root;
}

describe("versions", () => {
  test("this repo has one version everywhere, and the changelog names it", () => {
    const found = readVersions(repoRoot);
    const { version, wrong } = checkVersions(found);
    expect(wrong).toEqual([]);
    expect(version).toMatch(VERSION_RE);
    expect(found.length).toBeGreaterThan(20);
    expect(changelogHas(readFileSync(join(repoRoot, "CHANGELOG.md"), "utf8"), version)).toBe(true);
  });

  test("a package with another version is named", () => {
    const { wrong } = checkVersions(readVersions(fakeRepo("0.1.0", "0.0.0")));
    expect(wrong.map((w) => w.label)).toEqual(["apps/web/package.json", "bun.lock (@kivobot/web)"]);
  });

  test("compare and the version pattern", () => {
    expect(compareVersions("0.2.0", "0.1.9")).toBe(1);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
    expect(compareVersions("0.10.0", "0.9.0")).toBe(1);
    expect(VERSION_RE.test("1.2.3")).toBe(true);
    for (const bad of ["1.2", "01.2.3", "1.2.3-beta", "v1.2.3", ""]) {
      expect(VERSION_RE.test(bad)).toBe(false);
    }
  });
});

describe("version:bump", () => {
  test("writes the version everywhere and names the Unreleased part", () => {
    const root = fakeRepo();
    const changed = bump(root, "0.2.0", "2026-12-01");
    expect(changed.sort()).toEqual(
      [
        "CHANGELOG.md",
        "apps/desktop/src-tauri/Cargo.lock",
        "apps/desktop/src-tauri/Cargo.toml",
        "apps/desktop/src-tauri/launcher/Cargo.toml",
        "apps/desktop/src-tauri/tauri.conf.json",
        "apps/web/package.json",
        "bun.lock",
        "package.json",
      ].sort(),
    );
    const { version, wrong } = checkVersions(readVersions(root));
    expect(version).toBe("0.2.0");
    expect(wrong).toEqual([]);
    // Other crates and dependency versions are not touched.
    const lock = readFileSync(join(root, "apps/desktop/src-tauri/Cargo.lock"), "utf8");
    expect(lock).toContain('name = "serde"\nversion = "1.0.0"');
    const toml = readFileSync(join(root, "apps/desktop/src-tauri/Cargo.toml"), "utf8");
    expect(toml).toContain('serde = { version = "=1.0.0" }');
    const changelog = readFileSync(join(root, "CHANGELOG.md"), "utf8");
    expect(changelog).toContain("## Unreleased\n\n## 0.2.0 (2026-12-01)\n\n- A change.");
  });

  test("the same version again puts stray files back in line", () => {
    const root = fakeRepo("0.1.0", "0.0.0");
    expect(bump(root, "0.1.0", "2026-12-01").sort()).toEqual(["apps/web/package.json", "bun.lock"]);
    expect(checkVersions(readVersions(root)).wrong).toEqual([]);
  });

  test("refuses a lower version and a bad one, and changes nothing", () => {
    const root = fakeRepo("0.3.0");
    const before = readFileSync(join(root, "package.json"), "utf8");
    expect(() => bump(root, "0.2.9", "2026-12-01")).toThrow("lower than the current version");
    expect(() => bump(root, "0.4", "2026-12-01")).toThrow("not a version");
    expect(readFileSync(join(root, "package.json"), "utf8")).toBe(before);
  });

  test("a changelog without an Unreleased part gets the version with a note", () => {
    const text = bumpChangelog("# Changelog\n\n## 0.1.0 (2026-11-24)\n", "0.2.0", "2026-12-01");
    expect(text).toBe(
      "# Changelog\n\n## Unreleased\n\n## 0.2.0 (2026-12-01)\n\n- No changes written down.\n\n## 0.1.0 (2026-11-24)\n",
    );
    expect(bumpChangelog(text, "0.2.0", "2027-01-01")).toBe(text);
    expect(changelogHas(text, "0.2.0")).toBe(true);
    expect(changelogHas(text, "0.2")).toBe(false);
  });
});

describe("files that must not ship", () => {
  test("names", () => {
    for (const name of [
      ".env",
      ".env.local",
      ".kivobot-dev",
      ".kivobot-release",
      "update.key",
      "cert.pem",
      "id_ed25519",
      "fixtures",
      "chat.test.ts",
      "j01.e2e.ts",
      "kivobot.db",
      "kivobot.db-wal",
      "kivobot.db-shm",
      "kivobot.db-journal",
      "KivoBot.DB",
      "Cache.SQLite3-WAL",
      "data.sqlite-journal",
      "store-journal",
      "kivobotd.json",
      "KivoBotd.JSON",
      "daemon.log",
      "Crash.LOG",
      "bunfig.toml",
      ".git",
    ]) {
      expect(nameReason(name)).not.toBeNull();
    }
    for (const name of [
      "index.html",
      "keyboard.js",
      "environment.js",
      "0000_init.sql",
      "env.d",
      // The migration journal ships; so do files that only have "log" or "db" in the name.
      "_journal.json",
      "logger.js",
      "changelog.md",
      "indexeddb.js",
    ]) {
      expect(nameReason(name)).toBeNull();
    }
  });

  test("private keys in every PEM form", () => {
    const body = "MIGHkAIBADATBgcqhkjOPQIBBggqhkjOPQMBBwRtMGsCAQEEIBmO";
    const keys = [
      `-----BEGIN PRIVATE KEY-----\n${body}\n`,
      `-----BEGIN ENCRYPTED PRIVATE KEY-----\r\n${body}\r\n`,
      `-----BEGIN EC PRIVATE KEY-----\n${body}\n`,
      `-----BEGIN OPENSSH PRIVATE KEY-----\n${body}\n`,
      // The old encrypted form: two header lines and a blank line before the body.
      `-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-256-CBC,0123456789ABCDEF0123456789ABCDEF\n\n${body}\n`,
      `-----BEGIN PGP PRIVATE KEY BLOCK-----\nVersion: GnuPG v2\n\n${body}\n`,
      // A key inside a JSON string, as in a service account file.
      `{"private_key": "-----BEGIN PRIVATE KEY-----\\n${body}\\n-----END PRIVATE KEY-----\\n"}`,
    ];
    for (const key of keys) {
      expect(contentReason(Buffer.from(key), null)).toBe("holds a private key");
    }
    for (const notKey of [
      `-----BEGIN PUBLIC KEY-----\n${body}\n`,
      `-----BEGIN CERTIFICATE-----\n${body}\n`,
      "throw new Error('expected -----BEGIN RSA PRIVATE KEY-----')",
      "-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\n",
    ]) {
      expect(contentReason(Buffer.from(notKey), null)).toBeNull();
    }
  });

  test("the home folder, with or without a slash after it", () => {
    const home = "/Users/someone";
    const reason = "names the builder's home folder";
    expect(contentReason(Buffer.from("cwd=/Users/someone"), home)).toBe(reason);
    expect(contentReason(Buffer.from('"home":"/Users/someone","x":1'), home)).toBe(reason);
    expect(contentReason(Buffer.from("/Users/someone/src/app"), home)).toBe(reason);
    expect(contentReason(Buffer.from("/Users/someone\0"), home)).toBe(reason);
    expect(contentReason(Buffer.from("/Users/someone/src"), `${home}/`)).toBe(reason);
    // Another user whose name only starts the same way, then the real one later on.
    expect(contentReason(Buffer.from("/Users/someone-else/src"), home)).toBeNull();
    expect(contentReason(Buffer.from("/Users/someone2 /Users/someone"), home)).toBe(reason);
    expect(contentReason(Buffer.from("/Users/someone"), "/")).toBeNull();
  });

  test("the top of the DMG: only what is on the list", () => {
    const root = temp();
    write(root, "KivoBot.app/Contents/Info.plist", "<plist/>");
    write(root, "Read me first.txt", "KivoBot for Mac");
    write(root, ".VolumeIcon.icns", "icns");
    write(root, ".background/bg.png", "png");
    write(root, ".fseventsd/fseventsd-uuid", "0000");
    symlinkSync("/Applications", join(root, "Applications"));
    expect([...DMG_ROOT_ALLOWED].sort()).toEqual([
      ".VolumeIcon.icns",
      ".background",
      ".fseventsd",
      "Applications",
      "KivoBot.app",
      "Read me first.txt",
    ]);
    expect(scanDmgRoot(root, "/Users/someone")).toEqual({ hits: [], files: 5 });

    write(root, ".DS_Store", "x");
    write(root, "notes.txt", "x");
    write(root, ".Trashes/501/old.log", "x");
    write(root, ".background/build.log", "made in /Users/someone");
    const { hits } = scanDmgRoot(root, "/Users/someone");
    expect(hits.map((h) => `${h.path}: ${h.reason}`).sort()).toEqual([
      ".DS_Store: not expected at the top of the DMG",
      ".Trashes/501/old.log: a log file",
      ".Trashes: not expected at the top of the DMG",
      ".background/build.log: a log file",
      ".background/build.log: names the builder's home folder",
      "notes.txt: not expected at the top of the DMG",
    ]);
  });

  test("contents", () => {
    const body = "MIGHkAIBADATBgcqhkjOPQIBBggqhkjOPQMBBwRtMGsCAQEEIBmO";
    expect(contentReason(Buffer.from(`-----BEGIN PRIVATE KEY-----\n${body}\n`), null)).toBe(
      "holds a private key",
    );
    // A template in code that builds a PEM is not a key.
    const template = '"-----BEGIN PRIVATE KEY-----\\n" + body + "\\n-----END PRIVATE KEY-----"';
    expect(contentReason(Buffer.from(template), null)).toBeNull();
    const tauriKey = Buffer.from(
      // Split so this file itself never reads as a key to the repository scan (T57).
      `untrusted comment: ${"rsign"} encrypted secret key\nRWRTY0Iy...\n`,
    ).toString("base64");
    expect(contentReason(Buffer.from(tauriKey), null)).toBe("holds an update signing key");
    expect(contentReason(Buffer.from("built in /Users/someone/src/app"), "/Users/someone")).toBe(
      "names the builder's home folder",
    );
    expect(contentReason(Buffer.from("~/src/app"), "/Users/someone")).toBeNull();
  });

  test("walks a bundle and does not follow links", () => {
    const root = temp();
    write(root, "Contents/Resources/web/index.html", "<div id=root></div>");
    write(root, "Contents/Resources/.env", "A=1");
    write(root, "Contents/Resources/fixtures/a.json", "{}");
    const outside = temp();
    write(outside, "secret.pem", "x");
    symlinkSync(outside, join(root, "Contents", "Resources", "link"));
    const { hits, files } = scanBundle(root, null);
    expect(hits.map((h) => h.path).sort()).toEqual([
      "Contents/Resources/.env",
      "Contents/Resources/fixtures",
    ]);
    expect(files).toBe(3);
  });
});

describe("licences", () => {
  test("judge", () => {
    expect(judge("MIT")).toBe("ok");
    expect(judge("MIT OR Apache-2.0")).toBe("ok");
    expect(judge("(MIT OR Apache-2.0) AND Unicode-3.0")).toBe("ok");
    expect(judge("MIT/Apache-2.0")).toBe("ok");
    expect(judge("MPL-2.0")).toBe("note");
    expect(judge("GPL-3.0 OR MIT")).toBe("ok");
    expect(judge("GPL-3.0")).toBe("check");
    expect(judge("MIT AND GPL-3.0")).toBe("check");
    expect(judge("SEE LICENSE IN README.md")).toBe("check");
    expect(judge("")).toBe("check");
    expect(judge("Apache-2.0 WITH LLVM-exception OR MIT")).toBe("ok");
    expect(judge("GPL-2.0 WITH Classpath-exception-2.0")).toBe("check");
  });

  test("judge reads brackets: an AND with a strong copyleft part fails", () => {
    expect(judge("(MIT OR Apache-2.0) AND GPL-3.0")).toBe("check");
    expect(judge("GPL-3.0 AND (MIT OR Apache-2.0)")).toBe("check");
    expect(judge("(MIT OR GPL-3.0) AND (Apache-2.0 OR GPL-2.0)")).toBe("ok");
    expect(judge("(MIT OR Apache-2.0) AND MPL-2.0")).toBe("note");
    expect(judge("MIT OR (GPL-3.0 AND Apache-2.0)")).toBe("ok");
    expect(judge("MIT AND (GPL-3.0 OR (ISC AND MPL-2.0))")).toBe("note");
    // AND binds tighter than OR.
    expect(judge("MIT AND GPL-3.0 OR GPL-2.0")).toBe("check");
    expect(judge("GPL-3.0 OR MIT AND ISC")).toBe("ok");
    // Not well formed: a person has to read it.
    for (const bad of ["(MIT", "MIT)", "MIT AND", "OR MIT", "MIT Apache-2.0", "()", "MIT WITH"]) {
      expect(judge(bad)).toBe("check");
    }
  });

  test("an exception counts for one name and one version only", () => {
    const sdk = (version: string): Licensed => ({
      kind: "npm",
      name: "@anthropic-ai/claude-agent-sdk",
      version,
      licence: "SEE LICENSE IN README.md",
    });
    const mit: Licensed = { kind: "npm", name: "hono", version: "4.0.0", licence: "MIT" };
    const mpl: Licensed = {
      kind: "crate",
      name: "cssparser",
      version: "0.36.0",
      licence: "MPL-2.0",
    };
    const exceptions = { "@anthropic-ai/claude-agent-sdk@1.0.0": "read", "hono@4.0.0": "unused" };
    const sorted = sortLicences([sdk("1.0.0"), sdk("1.0.1"), mit, mpl], exceptions);
    expect(sorted.excepted).toEqual([sdk("1.0.0")]);
    expect(sorted.toCheck).toEqual([sdk("1.0.1")]);
    expect(sorted.notes).toEqual([mpl]);
    for (const key of Object.keys(LICENCE_EXCEPTIONS)) {
      expect(key).toMatch(/^@anthropic-ai\/[a-z0-9-]+@\d+\.\d+\.\d+$/);
    }
  });

  test("the exceptions fit the versions that are installed", () => {
    const { found } = npmLicences([join(repoRoot, "apps/daemon"), join(repoRoot, "apps/web")]);
    expect(sortLicences(found).toCheck).toEqual([]);
  });

  test("the licence field in its old and new forms", () => {
    expect(licenceField({ license: "MIT" })).toBe("MIT");
    expect(licenceField({ license: { type: "ISC" } })).toBe("ISC");
    expect(licenceField({ licenses: [{ type: "MIT" }, { type: "Apache-2.0" }] })).toBe(
      "MIT OR Apache-2.0",
    );
    expect(licenceField({})).toBe("");
  });

  test("cargo tree output: duplicates once, our own crates left out", () => {
    const out = [
      "kivobot-desktop v0.1.0 (/somewhere/src-tauri)\t",
      "kivobot-launcher v0.1.0 (/somewhere/src-tauri/launcher)\t",
      "tauri v2.12.5\tApache-2.0 OR MIT",
      "serde v1.0.229\tMIT OR Apache-2.0",
      "serde v1.0.229 (*)\tMIT OR Apache-2.0",
      "",
    ].join("\n");
    expect(parseCargoTree(out)).toEqual([
      { kind: "crate", name: "tauri", version: "2.12.5", licence: "Apache-2.0 OR MIT" },
      { kind: "crate", name: "serde", version: "1.0.229", licence: "MIT OR Apache-2.0" },
    ]);
  });

  test("npm: runtime dependencies through workspace packages, not dev ones", () => {
    const root = temp();
    const pkg = (dir: string, body: object) =>
      write(root, `${dir}/package.json`, JSON.stringify(body));
    pkg("apps/daemon", {
      name: "@kivobot/daemon",
      dependencies: { "@kivobot/core": "workspace:*", hono: "^4" },
      devDependencies: { vite: "^8" },
    });
    pkg("node_modules/@kivobot/core", { name: "@kivobot/core", dependencies: { zod: "^4" } });
    pkg("node_modules/hono", { name: "hono", version: "4.0.0", license: "MIT" });
    pkg("node_modules/zod", {
      name: "zod",
      version: "4.0.0",
      license: "MIT",
      optionalDependencies: { "not-here": "1" },
    });
    pkg("node_modules/vite", { name: "vite", version: "8.0.0", license: "MIT" });
    const { found, missing } = npmLicences([join(root, "apps/daemon")]);
    expect(found.map((p) => p.name).sort()).toEqual(["hono", "zod"]);
    expect(missing).toEqual([]);
  });
});

describe("the self-contained build cannot sign with an identity", () => {
  const shell = {
    PATH: "/usr/bin",
    HOME: "/Users/someone",
    RUSTFLAGS: "-C debuginfo=0",
    APPLE_SIGNING_IDENTITY: "Developer ID Application: Someone (ABCDE12345)",
    APPLE_CERTIFICATE: "base64",
    APPLE_CERTIFICATE_PASSWORD: "x",
    APPLE_ID: "someone@example.com",
    APPLE_PASSWORD: "x",
    APPLE_TEAM_ID: "ABCDE12345",
    APPLE_API_KEY: "x",
    APPLE_API_ISSUER: "x",
    APPLE_API_KEY_PATH: "/tmp/key.p8",
    APPLE_PROVIDER_SHORT_NAME: "x",
    APPLE_SOMETHING_NEW: "x",
    TAURI_SIGNING_PRIVATE_KEY: "x",
    TAURI_SIGNING_PRIVATE_KEY_PASSWORD: "x",
    TAURI_SIGNING_PRIVATE_KEY_PATH: "/tmp/update.key",
    TAURI_ENV_DEBUG: "1",
    APPLESAUCE: "kept",
  };

  test("no APPLE_ and no TAURI_SIGNING_ variable is left", () => {
    expect(withoutSigningEnv(shell)).toEqual({
      PATH: "/usr/bin",
      HOME: "/Users/someone",
      RUSTFLAGS: "-C debuginfo=0",
      TAURI_ENV_DEBUG: "1",
      APPLESAUCE: "kept",
    });
  });

  test("the environment for tauri build has none, with or without the DMG", () => {
    for (const dmg of [false, true]) {
      const env = buildEnv(shell, dmg);
      expect(Object.keys(env).filter((name) => /^(APPLE_|TAURI_SIGNING_)/.test(name))).toEqual([]);
      expect(env.PATH).toBe("/usr/bin");
      expect(env.KIVOBOT_BAKE_REPO).toBe("0");
      expect(env.CARGO_ENCODED_RUSTFLAGS).toStartWith("-C\x1fdebuginfo=0\x1f--remap-path-prefix=");
      expect(env.CI).toBe(dmg ? "true" : undefined);
    }
  });

  test("app-build.ts gives tauri build that environment and no other", () => {
    const code = readFileSync(join(repoRoot, "apps/desktop/src/app-build.ts"), "utf8");
    expect(code).toContain("const env = buildEnv(tauriEnv(), dmg, cargoDir);");
    expect(code.match(/process\.env/g)).toBeNull();
    const config = JSON.parse(
      readFileSync(join(repoRoot, "apps/desktop/src-tauri/tauri.app.conf.json"), "utf8"),
    );
    expect(config.bundle.macOS.signingIdentity).toBe("-");
  });
});

describe("disk images", () => {
  test("a volume left mounted is found and detached", () => {
    const dir = realpathSync(temp());
    const image = join(dir, "tiny.dmg");
    const made = Bun.spawnSync(
      [
        "/usr/bin/hdiutil",
        "create",
        "-size",
        "1m",
        "-fs",
        "HFS+",
        "-volname",
        "T",
        "-quiet",
        image,
      ],
      { stdout: "pipe", stderr: "pipe" },
    );
    expect(made.exitCode).toBe(0);
    const mountPoint = join(dir, "work", "mnt");
    expect(isMounted(mountPoint)).toBe(false);
    expect(detachStale(mountPoint)).toBe(false);
    try {
      attach(image, mountPoint, true);
      expect(isMounted(mountPoint)).toBe(true);
      // As the next build finds it after a crash: detach first, then the folder can go.
      expect(detachStale(mountPoint)).toBe(true);
      expect(isMounted(mountPoint)).toBe(false);
      rmSync(join(dir, "work"), { recursive: true });

      attach(image, mountPoint, true);
      expect(detachAll()).toEqual([]);
      expect(isMounted(mountPoint)).toBe(false);
    } finally {
      detachStale(mountPoint);
    }
  }, 60_000);
});

test("release:check and version:bump never publish", () => {
  for (const file of ["check.ts", "version-bump.ts", "../../apps/desktop/src/dmg.ts"]) {
    const code = readFileSync(join(import.meta.dir, file), "utf8")
      .split("\n")
      .filter((line) => !line.trim().startsWith("//"))
      .join("\n");
    for (const word of ["git", "gh", "curl", "scp", "rsync", "notarytool", "altool", "stapler"]) {
      expect(code).not.toMatch(new RegExp(`["'\`]${word}["'\`]`));
    }
    expect(code).not.toMatch(/fetch\(/);
  }
});

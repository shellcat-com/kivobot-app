import { describe, expect, test } from "bun:test";
import {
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
import { APP_PATH, appPathIn, extraConfigs, TARGET_DIR, targetDir } from "./app-build";
import { generateKey, newPassword } from "./release-key";
import {
  type AppConfig,
  appConfig,
  appProblems,
  baseUrlAllowed,
  bundleName,
  feedFor,
  makeFeed,
  PLATFORM,
  packApp,
  REAL_IDENTIFIER,
  signFile,
} from "./update-feed";

// The update feed (T57).

describe("the feed", () => {
  test("https anywhere, http only to this Mac", () => {
    expect(baseUrlAllowed("https://releases.example.com/kivobot/")).toBe(true);
    expect(baseUrlAllowed("http://127.0.0.1:47670/")).toBe(true);
    expect(baseUrlAllowed("http://localhost:47670/")).toBe(true);
    expect(baseUrlAllowed("http://192.168.1.4/")).toBe(false);
    expect(baseUrlAllowed("http://example.com/")).toBe(false);
    expect(baseUrlAllowed("file:///tmp/")).toBe(false);
    expect(baseUrlAllowed("not a url")).toBe(false);
  });

  test("latest.json has the version, the signature, and the bundle's address", () => {
    const feed = feedFor({
      version: "0.2.0",
      signature: "c2ln\n",
      baseUrl: "https://releases.example.com/kivobot",
      notes: "Fixes",
      date: new Date("2026-11-24T10:00:00.123Z"),
    });
    expect(feed).toEqual({
      version: "0.2.0",
      notes: "Fixes",
      pub_date: "2026-11-24T10:00:00Z",
      platforms: {
        [PLATFORM]: {
          signature: "c2ln",
          url: "https://releases.example.com/kivobot/KivoBot_0.2.0_aarch64.app.tar.gz",
        },
      },
    });
    expect(bundleName("1.0.0")).toBe("KivoBot_1.0.0_aarch64.app.tar.gz");
  });

  test("app:build passes extra --config files on", () => {
    expect(extraConfigs(["--config", "/a.json", "--other", "--config", "/b.json"])).toEqual([
      "--config",
      "/a.json",
      "--config",
      "/b.json",
    ]);
    expect(extraConfigs(["--config"])).toEqual([]);
  });

  test("packs one KivoBot.app folder and signs it bound to the version, with a throwaway key", () => {
    const dir = mkdtempSync(join(tmpdir(), "kivobot-feed-test-"));
    try {
      const app = join(dir, "KivoBot.app");
      mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
      writeFileSync(join(app, "Contents", "MacOS", "kivobot"), "binary");
      const key = join(dir, "throwaway.key");
      const password = newPassword();
      expect(generateKey(key, password)).toBe(true);
      expect(statSync(key).mode & 0o777).toBe(0o600);
      const bundle = join(dir, bundleName("0.2.0"));
      packApp(app, bundle);
      const list = Bun.spawnSync(["/usr/bin/tar", "-tzf", bundle]).stdout.toString().split("\n");
      expect(list[0]).toBe("KivoBot.app/");
      expect(list).toContain("KivoBot.app/Contents/MacOS/kivobot");
      expect(list.some((name) => name.includes("._"))).toBe(false);
      // The key is encrypted: it signs with its password and with nothing else.
      expect(() => signFile(bundle, "0.2.0", key, "")).toThrow();
      expect(() => signFile(bundle, "0.2.0", key, newPassword())).toThrow();
      expect(existsSync(`${bundle}.sig`)).toBe(false);
      const signature = signFile(bundle, "0.2.0", key, password);
      const text = Buffer.from(signature, "base64").toString("utf8");
      expect(text).toContain("version:0.2.0");
      expect(readFileSync(`${bundle}.sig`, "utf8")).toBe(signature);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);

  test("app:build builds into another Cargo folder when asked", () => {
    expect(targetDir([])).toBe(TARGET_DIR);
    expect(targetDir(["--config", "/a.json"])).toBe(TARGET_DIR);
    expect(targetDir(["--target-dir", "/tmp/elsewhere"])).toBe("/tmp/elsewhere");
    expect(appPathIn(TARGET_DIR)).toBe(APP_PATH);
    expect(appPathIn("/tmp/elsewhere")).toBe("/tmp/elsewhere/release/bundle/macos/KivoBot.app");
  });
});

describe("which app may get a signed feed", () => {
  const pubkey = "cHVibGljIGtleQ==";
  const real: AppConfig = {
    identifier: REAL_IDENTIFIER,
    updater: { pubkey, endpoints: [], requireSignedVersion: true },
  };
  const withUpdater = (more: Record<string, unknown>): AppConfig => ({
    identifier: REAL_IDENTIFIER,
    updater: { ...real.updater, ...more },
  });

  test("the real app, with no address yet or an https one", () => {
    expect(appProblems(real, pubkey)).toEqual([]);
    expect(appProblems(real, `${pubkey}\n`)).toEqual([]);
    expect(
      appProblems(withUpdater({ endpoints: ["https://releases.example.com/latest.json"] }), pubkey),
    ).toEqual([]);
    expect(appProblems(withUpdater({ dangerousInsecureTransportProtocol: false }))).toEqual([]);
  });

  test("not a build with another identifier", () => {
    expect(appProblems({ ...real, identifier: "app.kivobot.desktop.t57test" })).toEqual([
      "its identifier is app.kivobot.desktop.t57test, not app.kivobot.desktop",
    ]);
  });

  test("not an app with an http update address", () => {
    for (const endpoint of [
      "http://127.0.0.1:47670/latest.json",
      "http://localhost/latest.json",
      "http://example.com/latest.json",
      "file:///tmp/latest.json",
      "not a url",
    ]) {
      expect(appProblems(withUpdater({ endpoints: [endpoint] }))).toEqual([
        `its update address is not https: ${endpoint}`,
      ]);
    }
    expect(
      appProblems(withUpdater({ endpoints: ["https://a.example/l.json", "http://b.example/"] })),
    ).toEqual(["its update address is not https: http://b.example/"]);
  });

  test("not an app with a dangerous switch", () => {
    expect(appProblems(withUpdater({ dangerousInsecureTransportProtocol: true }))).toEqual([
      "its updater config sets dangerousInsecureTransportProtocol",
    ]);
    expect(appProblems(withUpdater({ dangerousAcceptInvalidCerts: true }))).toEqual([
      "its updater config sets dangerousAcceptInvalidCerts",
    ]);
  });

  test("not an app that skips the signed version, trusts another key, or has no updater", () => {
    expect(appProblems(withUpdater({ requireSignedVersion: false }))).toEqual([
      "its updater config does not set requireSignedVersion",
    ]);
    expect(appProblems(real, "YW5vdGhlciBrZXk=")).toEqual([
      "it trusts another public key than the one that pairs with the signing key",
    ]);
    expect(appProblems({ identifier: REAL_IDENTIFIER, updater: null })).toEqual([
      "it has no updater config",
    ]);
  });

  test("the test build's config gives every reason at once", () => {
    const problems = appProblems({
      identifier: "app.kivobot.desktop.t57test",
      updater: {
        pubkey,
        endpoints: ["http://127.0.0.1:47670/latest.json"],
        dangerousInsecureTransportProtocol: true,
        requireSignedVersion: true,
      },
    });
    expect(problems).toHaveLength(3);
  });

  test("the app is asked for its config, and an app that does not answer is refused", () => {
    const dir = mkdtempSync(join(tmpdir(), "kivobot-feed-config-"));
    try {
      const app = join(dir, "KivoBot.app");
      const exe = join(app, "Contents", "MacOS", "kivobot");
      mkdirSync(join(app, "Contents", "MacOS"), { recursive: true });
      // Stands in for the program: it answers only the argument update:feed passes.
      const answer = JSON.stringify({
        identifier: "app.kivobot.desktop.t57test",
        updater: { endpoints: ["http://127.0.0.1:47670/latest.json"] },
      });
      const script = `#!/bin/sh\n[ "$1" = "--kivobot-updater-config" ] || exit 4\necho '${answer}'\n`;
      writeFileSync(exe, script, { mode: 0o755 });
      expect(appConfig(app).identifier).toBe("app.kivobot.desktop.t57test");
      expect(appProblems(appConfig(app)).length).toBeGreaterThan(1);
      writeFileSync(exe, "#!/bin/sh\nexit 3\n", { mode: 0o755 });
      expect(() => appConfig(app)).toThrow(/did not say what its updater config is/);
      writeFileSync(exe, "#!/bin/sh\necho hello\n", { mode: 0o755 });
      expect(() => appConfig(app)).toThrow(/did not say what its updater config is/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("makeFeed refuses an http base address before it looks at the app", () => {
    expect(() =>
      makeFeed({ app: "/nowhere/KivoBot.app", outDir: "/nowhere/out", baseUrl: "http://a.b/" }),
    ).toThrow(/must be https/);
  });
});

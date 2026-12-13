// The helper's build (T44) with fake commands. One test at the end builds the real helper
// with swiftc, only when this Mac has Xcode, and never asks EventKit for anything.

import { afterAll, describe, expect, test } from "bun:test";
import {
  cpSync,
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
import { processRunner } from "../runner";
import {
  type BuildPorts,
  type CommandResult,
  codesignArgv,
  EVENTKIT_SOURCE_DIR,
  fileHash,
  findToolchain,
  HELPER_IDENTIFIER,
  HelperBuilder,
  realBuildPorts,
  sourceHash,
} from "./build";
import { eventKitHelper, helperRequest, parseHelperReply } from "./helper";

const XCODE = "/Applications/Xcode.app/Contents/Developer";
const SWIFTC = `${XCODE}/Toolchains/XcodeDefault.xctoolchain/usr/bin/swiftc`;
const SDK = `${XCODE}/Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk`;

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kivobot-eventkit-"));
  dirs.push(dir);
  return dir;
}

/** A Mac with Xcode where swiftc and codesign do what the test says. */
class FakeMac implements BuildPorts {
  platform = "darwin";
  arch = "arm64";
  files = new Set([XCODE, SWIFTC, SDK]);
  selected: CommandResult = { code: 0, stdout: `${XCODE}\n`, stderr: "" };
  swiftc: CommandResult = { code: 0, stdout: "", stderr: "" };
  codesign: CommandResult = { code: 0, stdout: "", stderr: "" };
  commands: string[][] = [];

  /** The toolchain is only what `files` says. The build's own files are real, in a temp folder. */
  exists = (path: string) =>
    this.files.has(path) || (path.startsWith(tmpdir()) && existsSync(path));
  runSync = (argv: string[]) => {
    this.commands.push(argv);
    return this.selected;
  };
  run = async (argv: string[]) => {
    this.commands.push(argv);
    if (argv[0] === SWIFTC) {
      if (this.swiftc.code === 0) writeFileSync(argv[argv.indexOf("-o") + 1] as string, "binary");
      return this.swiftc;
    }
    return this.codesign;
  };
}

describe("finding the toolchain", () => {
  test("uses Xcode's files and never runs the swiftc or xcrun stubs", () => {
    const mac = new FakeMac();
    expect(findToolchain(mac)).toEqual({ swiftc: SWIFTC, sdk: SDK });
    expect(mac.commands).toEqual([["/usr/bin/xcode-select", "-p"]]);
  });

  test("the Command Line Tools work too", () => {
    const mac = new FakeMac();
    const clt = "/Library/Developer/CommandLineTools";
    mac.selected = { code: 0, stdout: clt, stderr: "" };
    mac.files = new Set([clt, `${clt}/usr/bin/swiftc`, `${clt}/SDKs/MacOSX.sdk`]);
    expect(findToolchain(mac)).toEqual({
      swiftc: `${clt}/usr/bin/swiftc`,
      sdk: `${clt}/SDKs/MacOSX.sdk`,
    });
  });

  test("no developer folder, or one without swiftc, means no toolchain", () => {
    const none = new FakeMac();
    none.selected = {
      code: 2,
      stdout: "",
      stderr: "xcode-select: error: unable to get active developer directory",
    };
    expect(findToolchain(none)).toBeNull();
    const empty = new FakeMac();
    empty.files = new Set([XCODE]);
    expect(findToolchain(empty)).toBeNull();
    const linux = new FakeMac();
    linux.platform = "linux";
    expect(findToolchain(linux)).toBeNull();
    expect(linux.commands).toEqual([]);
  });
});

describe("building", () => {
  test("compiles with the Info.plist inside, signs ad hoc, and reuses the result", async () => {
    const mac = new FakeMac();
    const binDir = join(tempDir(), "bin");
    const builder = new HelperBuilder({ binDir, ports: mac });
    expect(builder.plan()).toEqual({ ok: true });

    const built = await builder.build();
    expect(built).toMatchObject({
      ok: true,
      binary: join(binDir, "kivobot-eventkit"),
      built: true,
    });
    const swiftc = mac.commands.find((c) => c[0] === SWIFTC) ?? [];
    expect(swiftc).toContain("-sectcreate");
    expect(swiftc.slice(swiftc.indexOf("__TEXT"), swiftc.indexOf("__TEXT") + 5)).toEqual([
      "__TEXT",
      "-Xlinker",
      "__info_plist",
      "-Xlinker",
      join(EVENTKIT_SOURCE_DIR, "Info.plist"),
    ]);
    expect(swiftc).toContain("arm64-apple-macos13.0");
    expect(swiftc).toContain(SDK);
    const sign = mac.commands.find((c) => c[0] === "/usr/bin/codesign") ?? [];
    expect(sign.slice(1, 6)).toEqual(["--force", "--sign", "-", "--identifier", HELPER_IDENTIFIER]);
    expect(readFileSync(join(binDir, "kivobot-eventkit"), "utf8")).toBe("binary");
    const stamp = JSON.parse(readFileSync(join(binDir, "kivobot-eventkit.json"), "utf8"));
    expect(stamp.hash).toBe(sourceHash("arm64"));
    expect(stamp.binary).toBe(fileHash(join(binDir, "kivobot-eventkit")));
    // Only the user may read, change, or run the helper.
    expect(statSync(binDir).mode & 0o777).toBe(0o700);
    expect(statSync(join(binDir, "kivobot-eventkit")).mode & 0o777).toBe(0o700);
    expect(statSync(join(binDir, "kivobot-eventkit.json")).mode & 0o777).toBe(0o600);

    // A second daemon run finds it current and builds nothing.
    const again = new FakeMac();
    const reused = await new HelperBuilder({ binDir, ports: again }).build();
    expect(reused).toMatchObject({ ok: true, built: false });
    expect(again.commands).toEqual([]);
  });

  test("a binary changed after the build is not intact and is built again", async () => {
    const mac = new FakeMac();
    const binDir = join(tempDir(), "bin");
    const builder = new HelperBuilder({ binDir, ports: mac });
    await builder.build();
    const binary = join(binDir, "kivobot-eventkit");
    expect(builder.intact(binary)).toBe(true);
    expect(builder.intact("/somewhere/else/kivobot-eventkit")).toBe(false);
    writeFileSync(binary, "someone else's program");
    expect(builder.intact(binary)).toBe(false);
    expect(builder.current()).toBe(false);
    expect(await builder.build({ retry: true })).toMatchObject({ ok: true, built: true });
    expect(readFileSync(binary, "utf8")).toBe("binary");
    expect(builder.intact(binary)).toBe(true);
  });

  test("a stamp without the binary's hash builds again", async () => {
    const mac = new FakeMac();
    const binDir = join(tempDir(), "bin");
    mkdirSync(binDir, { recursive: true });
    writeFileSync(join(binDir, "kivobot-eventkit"), "binary");
    writeFileSync(
      join(binDir, "kivobot-eventkit.json"),
      JSON.stringify({ hash: sourceHash("arm64") }),
    );
    expect(await new HelperBuilder({ binDir, ports: mac }).build()).toMatchObject({ built: true });
  });

  test("a missing source is a failed build, so AppleScript takes over", async () => {
    const mac = new FakeMac();
    const sourceDir = tempDir();
    cpSync(join(EVENTKIT_SOURCE_DIR, "Info.plist"), join(sourceDir, "Info.plist"));
    const builder = new HelperBuilder({ binDir: join(tempDir(), "bin"), ports: mac, sourceDir });
    const result = await builder.build();
    expect(result).toMatchObject({ ok: false, fallback: "helper_failed" });
    expect(mac.commands.some((c) => c[0] === SWIFTC)).toBe(false);
  });

  test("an existing bin folder is made private", async () => {
    const binDir = join(tempDir(), "bin");
    mkdirSync(binDir, { recursive: true, mode: 0o755 });
    await new HelperBuilder({ binDir, ports: new FakeMac() }).build();
    expect(statSync(binDir).mode & 0o777).toBe(0o700);
  });

  test("a changed source builds again", async () => {
    const mac = new FakeMac();
    const binDir = join(tempDir(), "bin");
    mkdirSync(binDir, { recursive: true });
    writeFileSync(join(binDir, "kivobot-eventkit"), "old");
    writeFileSync(join(binDir, "kivobot-eventkit.json"), JSON.stringify({ hash: "old" }));
    const built = await new HelperBuilder({ binDir, ports: mac }).build();
    expect(built).toMatchObject({ ok: true, built: true });
    expect(readFileSync(join(binDir, "kivobot-eventkit"), "utf8")).toBe("binary");
  });

  test("without Xcode it says no_xcode and runs no compiler", async () => {
    const mac = new FakeMac();
    mac.selected = { code: 2, stdout: "", stderr: "" };
    const builder = new HelperBuilder({ binDir: join(tempDir(), "bin"), ports: mac });
    expect(builder.plan()).toEqual({ ok: false, fallback: "no_xcode" });
    expect(await builder.build()).toMatchObject({ ok: false, fallback: "no_xcode" });
    expect(mac.commands.every((c) => c[0] === "/usr/bin/xcode-select")).toBe(true);
  });

  test("a failed compile is kept until Connect tries again", async () => {
    const mac = new FakeMac();
    mac.swiftc = { code: 1, stdout: "", stderr: "main.swift:1:1: error: something" };
    const binDir = join(tempDir(), "bin");
    const builder = new HelperBuilder({ binDir, ports: mac });
    const failed = await builder.build();
    expect(failed).toEqual({
      ok: false,
      fallback: "helper_failed",
      detail: "swiftc ended with 1: main.swift:1:1: error: something",
    });
    expect(builder.plan()).toEqual({ ok: false, fallback: "helper_failed" });
    const compiles = () => mac.commands.filter((c) => c[0] === SWIFTC).length;
    await builder.build();
    expect(compiles()).toBe(1);
    mac.swiftc = { code: 0, stdout: "", stderr: "" };
    expect(await builder.build({ retry: true })).toMatchObject({ ok: true, built: true });
    expect(compiles()).toBe(2);
    // No temporary file is left behind.
    expect(new Bun.Glob("*.tmp").scanSync(binDir).next().done).toBe(true);
  });

  test("a failed signature is a failed build", async () => {
    const mac = new FakeMac();
    mac.codesign = { code: 1, stdout: "", stderr: "codesign: internal error" };
    const binDir = join(tempDir(), "bin");
    const result = await new HelperBuilder({ binDir, ports: mac }).build();
    expect(result).toMatchObject({ ok: false, fallback: "helper_failed" });
    expect(existsSync(join(binDir, "kivobot-eventkit"))).toBe(false);
  });

  test("two callers at once share one build", async () => {
    const mac = new FakeMac();
    const builder = new HelperBuilder({ binDir: join(tempDir(), "bin"), ports: mac });
    await Promise.all([builder.build(), builder.build()]);
    expect(mac.commands.filter((c) => c[0] === SWIFTC)).toHaveLength(1);
  });

  test("the signature never uses an Apple identity", () => {
    expect(codesignArgv("/x")).toEqual([
      "/usr/bin/codesign",
      "--force",
      "--sign",
      "-",
      "--identifier",
      "app.kivobot.eventkit",
      "/x",
    ]);
  });
});

test("under bun test the daemon's helper never builds or runs", async () => {
  const dataDir = tempDir();
  const helper = eventKitHelper({ dataDir });
  expect(helper.plan()).toEqual({ ok: false, fallback: "helper_failed" });
  expect(await helper.prepare({ retry: true })).toMatchObject({
    ok: false,
    fallback: "helper_failed",
  });
  expect(existsSync(join(dataDir, "bin"))).toBe(false);
});

describe("the process protocol, with a fake helper program", () => {
  /** A shell script that stands in for the helper. */
  function script(body: string): string {
    const file = join(tempDir(), "fake-helper");
    writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
    return file;
  }

  test("the request goes in on standard input and one reply comes back", async () => {
    const file = script(`read line\nprintf '{"result":{"got":%s}}\\n' "$line"`);
    const output = await processRunner([file]).run({
      source: helperRequest("list_events", { start: 1, end: 2 }),
      timeoutMs: 5_000,
    });
    expect(parseHelperReply(output)).toEqual({
      kind: "result",
      result: { got: { op: "list_events", input: { start: 1, end: 2 } } },
    });
  });

  test("a helper that hangs is stopped at the time limit", async () => {
    const file = script("sleep 30");
    const started = Date.now();
    const output = await processRunner([file]).run({ source: "{}", timeoutMs: 300 });
    expect(parseHelperReply(output)).toEqual({ kind: "timeout" });
    expect(Date.now() - started).toBeLessThan(5_000);
  });

  test("a helper that prints too much is stopped", async () => {
    const file = script("yes x");
    const output = await processRunner([file], { maxOutputBytes: 64 * 1024 }).run({
      source: "{}",
      timeoutMs: 5_000,
    });
    expect(output.tooLong).toBe(true);
    expect(parseHelperReply(output)).toEqual({ kind: "too_long" });
  });

  test("replies of every kind are read, and anything else is unreadable", () => {
    const out = (stdout: string, exitCode = 0) => ({
      stdout,
      stderr: "boom",
      exitCode,
      timedOut: false,
    });
    expect(parseHelperReply(out('{"problem":"No calendar has that name."}'))).toEqual({
      kind: "problem",
      message: "No calendar has that name.",
    });
    expect(parseHelperReply(out('{"denied":{"entity":"event","status":"restricted"}}'))).toEqual({
      kind: "denied",
      status: "restricted",
    });
    expect(parseHelperReply(out('{"failure":{"message":"x"}}'))).toEqual({
      kind: "failure",
      message: "x",
    });
    for (const bad of ["", "[]", '{"result":[]}', "{", '{"other":1}']) {
      expect(parseHelperReply(out(bad, 134)).kind).toBe("unreadable");
    }
  });
});

// The real build, once, only where Xcode is. It runs the helper with calls that never reach
// EventKit: an unknown call and a request that is not JSON.
const toolchain = findToolchain(realBuildPorts());
const realBuild = toolchain ? test : test.skip;

realBuild(
  "swiftc builds the real helper, signed ad hoc with its Info.plist inside",
  async () => {
    const binDir = join(tempDir(), "bin");
    const builder = new HelperBuilder({ binDir });
    const started = performance.now();
    const built = await builder.build();
    const seconds = ((performance.now() - started) / 1000).toFixed(1);
    expect(built).toMatchObject({ ok: true, built: true });
    if (!built.ok) return;
    console.log(
      `eventkit helper: built in ${seconds}s, ${Bun.file(built.binary).size} bytes (${built.binary})`,
    );

    const signature = Bun.spawnSync(["/usr/bin/codesign", "-dv", built.binary], { stderr: "pipe" });
    const info = signature.stderr.toString();
    expect(info).toContain("Signature=adhoc");
    expect(info).toContain(`Identifier=${HELPER_IDENTIFIER}`);
    expect(info).toMatch(/Info\.plist entries=\d+/);
    expect(builder.intact(built.binary)).toBe(true);
    expect(statSync(built.binary).mode & 0o777).toBe(0o700);
    const bytes = readFileSync(built.binary).toString("latin1");
    expect(bytes).toContain("NSCalendarsFullAccessUsageDescription");
    expect(bytes).toContain("NSRemindersFullAccessUsageDescription");

    const run = (source: string) =>
      processRunner([built.binary]).run({ source, timeoutMs: 15_000 });
    expect(parseHelperReply(await run(helperRequest("nope" as "status", {})))).toEqual({
      kind: "problem",
      message: "The helper has no call named nope.",
    });
    expect(parseHelperReply(await run("not json"))).toEqual({
      kind: "failure",
      message: "The request was not valid JSON.",
    });
  },
  240_000,
);

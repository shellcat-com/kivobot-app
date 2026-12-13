// Builds KivoBot's EventKit helper (T44) from packages/app-mac/eventkit/ with the swiftc of
// the installed Xcode, into <data>/bin/. The Info.plist with the usage text for Calendars and
// Reminders goes into the binary's __TEXT,__info_plist section, and the binary is signed
// ad hoc (`codesign -s -`). No Apple account and no notarisation.
//
// The toolchain is found by its files, never by running /usr/bin/swiftc or xcrun: on a Mac
// without Xcode those are stubs that open the "install the developer tools" dialog.

import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { MacAccessFallback } from "@kivobot/contracts";
import { resourcePath } from "@kivobot/engine-kit/app-bundle";

/** The Swift source and the Info.plist. The self-contained app ships them as resources (T53). */
export const EVENTKIT_SOURCE_DIR =
  resourcePath("eventkit") ?? join(import.meta.dir, "../../eventkit");
export const HELPER_NAME = "kivobot-eventkit";
/** The code signing identifier, the same as the Info.plist's CFBundleIdentifier. */
export const HELPER_IDENTIFIER = "app.kivobot.eventkit";
/** The oldest macOS the helper runs on. Full access to calendars came in macOS 14. */
export const HELPER_MIN_MACOS = "13.0";
/** The longest a build may take. A first build on a busy Mac can take a minute. */
export const BUILD_TIMEOUT_MS = 180_000;
/** Raised when the build itself changes, so a helper built the old way is rebuilt. */
const BUILD_FORMAT = 1;

export interface CommandResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** What the builder needs from the Mac. Tests pass fakes. */
export interface BuildPorts {
  platform: string;
  arch: string;
  exists(path: string): boolean;
  /** Runs a short command and waits, such as `xcode-select -p`. */
  runSync(argv: string[]): CommandResult;
  /** Runs a command and waits, stopping it after `timeoutMs`. */
  run(argv: string[], timeoutMs: number): Promise<CommandResult>;
}

/** The swiftc and macOS SDK of the installed Xcode or Command Line Tools. */
export interface Toolchain {
  swiftc: string;
  sdk: string;
}

/** What a build is expected to give: the helper, or the reason for AppleScript. */
export type HelperPlan = { ok: true } | { ok: false; fallback: MacAccessFallback };

/** A built helper, or why there is none. */
export type HelperBuild =
  | { ok: true; binary: string; built: boolean; ms: number }
  | { ok: false; fallback: MacAccessFallback; detail: string };

export function realBuildPorts(): BuildPorts {
  return {
    platform: process.platform,
    arch: process.arch,
    exists: existsSync,
    runSync(argv) {
      const out = Bun.spawnSync(argv, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
      return { code: out.exitCode, stdout: out.stdout.toString(), stderr: out.stderr.toString() };
    },
    async run(argv, timeoutMs) {
      const proc = Bun.spawn(argv, { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
      const timer = setTimeout(() => proc.kill("SIGKILL"), timeoutMs);
      try {
        const [stdout, stderr, code] = await Promise.all([
          new Response(proc.stdout).text(),
          new Response(proc.stderr).text(),
          proc.exited,
        ]);
        return { code: proc.signalCode !== null ? null : code, stdout, stderr };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

/** The toolchain, or null when Xcode and the Command Line Tools are both missing. */
export function findToolchain(ports: BuildPorts): Toolchain | null {
  if (ports.platform !== "darwin") return null;
  const selected = ports.runSync(["/usr/bin/xcode-select", "-p"]);
  const dev = selected.code === 0 ? selected.stdout.trim() : "";
  if (!dev || !ports.exists(dev)) return null;
  // Xcode keeps them in its default toolchain and platform; the Command Line Tools at the top.
  const swiftc = [
    join(dev, "Toolchains/XcodeDefault.xctoolchain/usr/bin/swiftc"),
    join(dev, "usr/bin/swiftc"),
  ].find((p) => ports.exists(p));
  const sdk = [
    join(dev, "Platforms/MacOSX.platform/Developer/SDKs/MacOSX.sdk"),
    join(dev, "SDKs/MacOSX.sdk"),
  ].find((p) => ports.exists(p));
  return swiftc && sdk ? { swiftc, sdk } : null;
}

/** A hash of what goes into the helper. A different hash means it must be built again. */
export function sourceHash(arch: string, sourceDir = EVENTKIT_SOURCE_DIR): string {
  const hash = createHash("sha256");
  hash.update(`format ${BUILD_FORMAT} ${arch} ${HELPER_MIN_MACOS}\n`);
  for (const file of ["main.swift", "Info.plist"]) {
    hash.update(`${file}\n`);
    hash.update(readFileSync(join(sourceDir, file)));
  }
  return hash.digest("hex");
}

/** The swiftc command line. The Info.plist goes into the binary for the macOS prompt. */
export function swiftcArgv(
  toolchain: Toolchain,
  arch: string,
  output: string,
  sourceDir = EVENTKIT_SOURCE_DIR,
): string[] {
  const target = `${arch === "x64" ? "x86_64" : "arm64"}-apple-macos${HELPER_MIN_MACOS}`;
  return [
    toolchain.swiftc,
    "-O",
    "-swift-version",
    "5",
    "-target",
    target,
    "-sdk",
    toolchain.sdk,
    "-framework",
    "EventKit",
    "-Xlinker",
    "-sectcreate",
    "-Xlinker",
    "__TEXT",
    "-Xlinker",
    "__info_plist",
    "-Xlinker",
    join(sourceDir, "Info.plist"),
    "-o",
    output,
    join(sourceDir, "main.swift"),
  ];
}

/** The ad hoc signature. No Apple identity is used. */
export function codesignArgv(binary: string): string[] {
  return ["/usr/bin/codesign", "--force", "--sign", "-", "--identifier", HELPER_IDENTIFIER, binary];
}

export interface HelperBuilderOptions {
  /** Where the helper goes: <data>/bin. */
  binDir: string;
  ports?: BuildPorts;
  sourceDir?: string;
  buildTimeoutMs?: number;
}

/**
 * Builds the helper once and reuses it while its source is the same. Calendar and Reminders
 * share one builder, so a build runs at most once at a time.
 */
export class HelperBuilder {
  readonly binary: string;
  private readonly stampFile: string;
  private readonly ports: BuildPorts;
  private readonly sourceDir: string;
  private toolchain: Toolchain | null | undefined;
  private pending: Promise<HelperBuild> | null = null;
  private failed: HelperBuild | null = null;

  constructor(private readonly options: HelperBuilderOptions) {
    this.binary = join(options.binDir, HELPER_NAME);
    this.stampFile = join(options.binDir, `${HELPER_NAME}.json`);
    this.ports = options.ports ?? realBuildPorts();
    this.sourceDir = options.sourceDir ?? EVENTKIT_SOURCE_DIR;
  }

  /** The helper on disk was built from the current source and has not changed since. */
  current(): boolean {
    if (!this.ports.exists(this.binary)) return false;
    try {
      const stamp = this.stamp();
      return (
        stamp?.hash === sourceHash(this.ports.arch, this.sourceDir) && this.intact(this.binary)
      );
    } catch {
      return false;
    }
  }

  /**
   * The binary is the one KivoBot built: its sha256 matches the stamp. Checked before each
   * start, so a binary replaced in <data>/bin is never run.
   */
  intact(binary: string): boolean {
    if (binary !== this.binary) return false;
    try {
      const recorded = this.stamp()?.binary;
      return typeof recorded === "string" && recorded === fileHash(binary);
    } catch {
      return false;
    }
  }

  private stamp(): { hash?: unknown; binary?: unknown } | null {
    try {
      return JSON.parse(readFileSync(this.stampFile, "utf8")) as {
        hash?: unknown;
        binary?: unknown;
      };
    } catch {
      return null;
    }
  }

  /**
   * What `build()` is expected to give, without building: the helper's path, or the reason
   * KivoBot uses AppleScript. Quick: it reads files and runs `xcode-select -p` at most once.
   */
  plan(): HelperPlan {
    if (this.failed && !this.failed.ok) return { ok: false, fallback: this.failed.fallback };
    if (this.ports.platform !== "darwin") return { ok: false, fallback: "helper_failed" };
    if (this.current()) return { ok: true };
    return this.findToolchain() ? { ok: true } : { ok: false, fallback: "no_xcode" };
  }

  /**
   * The helper, built when it is missing or out of date. A failure is kept, so a tool call
   * does not try again. `retry` forgets it, as Connect does.
   */
  async build(options: { retry?: boolean } = {}): Promise<HelperBuild> {
    if (options.retry) {
      this.failed = null;
      this.toolchain = undefined;
    }
    if (this.failed) return this.failed;
    if (this.pending) return this.pending;
    this.pending = this.buildNow().finally(() => {
      this.pending = null;
    });
    const result = await this.pending;
    if (!result.ok) this.failed = result;
    return result;
  }

  private findToolchain(): Toolchain | null {
    if (this.toolchain === undefined) this.toolchain = findToolchain(this.ports);
    return this.toolchain;
  }

  private async buildNow(): Promise<HelperBuild> {
    const started = Date.now();
    if (this.ports.platform !== "darwin") {
      return { ok: false, fallback: "helper_failed", detail: "The helper works only on macOS." };
    }
    if (this.current()) return { ok: true, binary: this.binary, built: false, ms: 0 };
    const toolchain = this.findToolchain();
    if (!toolchain) {
      return { ok: false, fallback: "no_xcode", detail: "Xcode is not on this Mac." };
    }
    const temp = join(this.options.binDir, `${HELPER_NAME}.${process.pid}.${started}.tmp`);
    const timeout = this.options.buildTimeoutMs ?? BUILD_TIMEOUT_MS;
    try {
      // Inside the try: a missing source file is a failed build, so AppleScript takes over.
      const hash = sourceHash(this.ports.arch, this.sourceDir);
      // Only the user may read, change, or run what is in <data>/bin.
      mkdirSync(this.options.binDir, { recursive: true, mode: 0o700 });
      chmodSync(this.options.binDir, 0o700);
      const compiled = await this.ports.run(
        swiftcArgv(toolchain, this.ports.arch, temp, this.sourceDir),
        timeout,
      );
      if (compiled.code !== 0 || !this.ports.exists(temp)) {
        return { ok: false, fallback: "helper_failed", detail: firstLine(compiled, "swiftc") };
      }
      const signed = await this.ports.run(codesignArgv(temp), 30_000);
      if (signed.code !== 0) {
        return { ok: false, fallback: "helper_failed", detail: firstLine(signed, "codesign") };
      }
      chmodSync(temp, 0o700);
      const binary = fileHash(temp);
      renameSync(temp, this.binary);
      const stamp = { hash, binary, builtAt: new Date().toISOString() };
      writeFileSync(this.stampFile, `${JSON.stringify(stamp)}\n`, { mode: 0o600 });
      chmodSync(this.stampFile, 0o600);
      return { ok: true, binary: this.binary, built: true, ms: Date.now() - started };
    } catch (error) {
      return { ok: false, fallback: "helper_failed", detail: String(error) };
    } finally {
      rmSync(temp, { force: true });
    }
  }
}

/** The sha256 of a file, in hex. */
export function fileHash(path: string): string {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

function firstLine(result: CommandResult, tool: string): string {
  const line = `${result.stderr}\n${result.stdout}`
    .split("\n")
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  const why = result.code === null ? "was stopped" : `ended with ${result.code}`;
  return `${tool} ${why}${line ? `: ${line.slice(0, 300)}` : ""}`;
}

// `bun run apps/desktop/src/platform-build.ts`: the self-contained app for Windows or Linux
// (M3, T55). UNTESTED: it has never run, because there is no Windows or Linux computer here.
// It does on those systems what `bun run app:build` does on a Mac (app-build.ts):
//
// 1. builds the web app;
// 2. compiles the daemon with `bun build --compile` for this computer's system, as a Tauri
//    sidecar named for the Rust target (kivobotd-<triple>[.exe]);
// 3. stages the files the daemon reads, without the Mac-only ones (the Mac scripts and the
//    EventKit source);
// 4. on Windows, makes target/app-stage/icon.ico from icons/128x128@2x.png;
// 5. runs `tauri build` with tauri.app.conf.json, on top of tauri.<system>.conf.json, which
//    Tauri merges by itself: NSIS and MSI on Windows, AppImage and deb on Linux.
//
// `--dry-run` prints the steps on any system, this Mac included, and builds nothing. On a Mac
// without `--dry-run` it stops: use `bun run app:build` there.

import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { BUN_VERSION, RESOURCES } from "./app-build";
import { desktopDir, repoRoot } from "./tauri";

export type BuildSystem = "windows" | "linux";

export interface BuildTarget {
  system: BuildSystem;
  arch: "x64" | "arm64";
  /** `bun build --compile --target=` */
  bunTarget: string;
  /** The Rust target triple Tauri names the sidecar after. */
  rustTriple: string;
  /** `tauri build --bundles` */
  bundles: string[];
}

export const BUILD_TARGETS: readonly BuildTarget[] = [
  {
    system: "windows",
    arch: "x64",
    bunTarget: "bun-windows-x64",
    rustTriple: "x86_64-pc-windows-msvc",
    bundles: ["nsis", "msi"],
  },
  {
    system: "linux",
    arch: "x64",
    bunTarget: "bun-linux-x64",
    rustTriple: "x86_64-unknown-linux-gnu",
    bundles: ["appimage", "deb"],
  },
  {
    system: "linux",
    arch: "arm64",
    bunTarget: "bun-linux-arm64",
    rustTriple: "aarch64-unknown-linux-gnu",
    bundles: ["appimage", "deb"],
  },
];

/** The target for a Node platform and arch, or null (macOS, Windows on Arm, others). */
export function targetFor(platform: string, arch: string): BuildTarget | null {
  const system = platform === "win32" ? "windows" : platform === "linux" ? "linux" : null;
  return BUILD_TARGETS.find((t) => t.system === system && t.arch === arch) ?? null;
}

/** The sidecar's file name in the stage folder, as Tauri looks for it. */
export function sidecarName(target: BuildTarget): string {
  return `kivobotd-${target.rustTriple}${target.system === "windows" ? ".exe" : ""}`;
}

/** Resources that are only for the Mac apps. Windows and Linux hide those apps. */
export const MAC_ONLY_RESOURCES = new Set(["mac-scripts", "eventkit"]);

/** What ships on Windows and Linux: every resource but the Mac-only ones. */
export function resourcesFor(): typeof RESOURCES {
  return RESOURCES.filter((resource) => !MAC_ONLY_RESOURCES.has(resource.to));
}

/**
 * An .ico file that holds one PNG picture (Windows Vista and later read these). The PNG must
 * be 256 px or smaller a side: the ICO header has one byte per side, and 0 means 256.
 */
export function icoFromPng(png: Uint8Array): Uint8Array {
  const isPng = png[0] === 0x89 && png[1] === 0x50 && png[2] === 0x4e && png[3] === 0x47;
  if (!isPng || png.length < 24) throw new Error("icoFromPng needs a PNG file.");
  const view = new DataView(png.buffer, png.byteOffset, png.byteLength);
  const width = view.getUint32(16);
  const height = view.getUint32(20);
  if (width > 256 || height > 256) throw new Error("An ICO picture is at most 256 px a side.");
  const out = new Uint8Array(6 + 16 + png.length);
  const head = new DataView(out.buffer);
  head.setUint16(0, 0, true); // reserved
  head.setUint16(2, 1, true); // 1 = icon
  head.setUint16(4, 1, true); // one picture
  out[6] = width === 256 ? 0 : width;
  out[7] = height === 256 ? 0 : height;
  out[8] = 0; // no palette
  out[9] = 0; // reserved
  head.setUint16(10, 1, true); // colour planes
  head.setUint16(12, 32, true); // bits per pixel
  head.setUint32(14, png.length, true);
  head.setUint32(18, 22, true); // the picture starts after the header and the one entry
  out.set(png, 22);
  return out;
}

export interface Step {
  argv: string[];
  cwd: string;
}

export interface Paths {
  bun: string;
  repo: string;
  desktop: string;
  stage: string;
}

/** The commands the build runs, in order. Staging and the icon are done in between. */
export function buildSteps(target: BuildTarget, paths: Paths): { before: Step[]; after: Step[] } {
  const tauriDir = join(paths.desktop, "src-tauri");
  return {
    before: [
      { argv: [paths.bun, "run", "build"], cwd: paths.repo },
      {
        argv: [
          paths.bun,
          "build",
          "--compile",
          "--minify",
          "--no-compile-autoload-bunfig",
          "--no-compile-autoload-dotenv",
          `--target=${target.bunTarget}`,
          "--external",
          "playwright-core",
          join(paths.repo, "apps", "daemon", "src", "app-main.ts"),
          "--outfile",
          join(paths.stage, sidecarName(target)),
        ],
        cwd: paths.repo,
      },
    ],
    after: [
      {
        argv: [
          paths.bun,
          "x",
          "tauri",
          "build",
          "--bundles",
          target.bundles.join(","),
          "--config",
          join(tauriDir, "tauri.app.conf.json"),
        ],
        cwd: paths.desktop,
      },
    ],
  };
}

function stageResources(stage: string): void {
  const root = join(stage, "kivobot-files");
  rmSync(root, { recursive: true, force: true });
  for (const resource of resourcesFor()) {
    const from = resolve(repoRoot, resource.from);
    if (!existsSync(from)) throw new Error(`Missing ${resource.from}.`);
    const keep = resource.keep;
    cpSync(from, join(root, resource.to), {
      recursive: true,
      dereference: true,
      filter: (src) => keep === undefined || keep(basename(src)),
    });
  }
}

async function runStep(step: Step, env: Record<string, string | undefined>): Promise<void> {
  console.log(`\n$ ${step.argv.join(" ")}`);
  const proc = Bun.spawn(step.argv, { cwd: step.cwd, env, stdout: "inherit", stderr: "inherit" });
  const code = await proc.exited;
  if (code !== 0) {
    console.error(`Failed with exit code ${code}: ${step.argv.join(" ")}`);
    process.exit(code);
  }
}

if (import.meta.main) {
  const dryRun = process.argv.includes("--dry-run");
  const onMac = process.platform === "darwin";
  if (onMac && !dryRun) {
    console.error("On a Mac, use `bun run app:build`. This script is for Windows and Linux.");
    process.exit(1);
  }
  // A dry run on a Mac shows the Linux x64 plan.
  const target = onMac
    ? (BUILD_TARGETS[1] as BuildTarget)
    : targetFor(process.platform, process.arch);
  if (!target) {
    console.error(`No build is written for ${process.platform} ${process.arch}.`);
    process.exit(1);
  }
  if (!dryRun && Bun.version !== BUN_VERSION) {
    console.error(
      `This build makes the daemon with Bun ${BUN_VERSION}, but this is Bun ${Bun.version}.`,
    );
    process.exit(1);
  }
  const tauriDir = join(desktopDir, "src-tauri");
  const stage = join(tauriDir, "target", "app-stage");
  const steps = buildSteps(target, {
    bun: process.execPath,
    repo: repoRoot,
    desktop: desktopDir,
    stage,
  });
  const separator = target.system === "windows" ? ";" : ":";
  const cargoBin = join(homedir(), ".cargo", "bin");
  const env = {
    ...process.env,
    PATH: `${cargoBin}${separator}${process.env.PATH ?? process.env.Path ?? ""}`,
    CARGO_TARGET_DIR: join(tauriDir, "target", "self-contained"),
    KIVOBOT_BAKE_REPO: "0",
    CARGO_ENCODED_RUSTFLAGS: [
      ...(process.env.RUSTFLAGS ?? "").split(/\s+/).filter(Boolean),
      `--remap-path-prefix=${homedir()}=~`,
    ].join("\x1f"),
  };

  console.log(`KivoBot for ${target.system} ${target.arch} (untested)`);
  if (dryRun) {
    for (const step of steps.before) console.log(`  ${step.argv.join(" ")}`);
    console.log(
      `  stage: ${resourcesFor()
        .map((r) => r.to)
        .join(", ")} into ${join(stage, "kivobot-files")}`,
    );
    if (target.system === "windows") console.log(`  icon: ${join(stage, "icon.ico")}`);
    for (const step of steps.after) console.log(`  ${step.argv.join(" ")}`);
    process.exit(0);
  }

  mkdirSync(stage, { recursive: true });
  for (const step of steps.before) await runStep(step, env);
  stageResources(stage);
  if (target.system === "windows") {
    const png = readFileSync(join(tauriDir, "icons", "128x128@2x.png"));
    writeFileSync(join(stage, "icon.ico"), icoFromPng(png));
  }
  for (const step of steps.after) await runStep(step, env);
  const out = join(tauriDir, "target", "self-contained", "release", "bundle");
  console.log(`\nInstallers (untested): ${target.bundles.map((b) => join(out, b)).join(", ")}`);
}

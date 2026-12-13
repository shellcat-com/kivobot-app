// `bun run app:build`: the self-contained KivoBot.app (M3, T53). It runs without this
// repository and without a Bun install: the daemon is one executable (`bun build --compile`)
// shipped as a Tauri sidecar in Contents/MacOS/kivobotd, and the files it reads ship in
// Contents/Resources/kivobot-files/. Apple silicon only, signed ad hoc (no Apple account).
// The root script runs this under the heavy lock.
//
// `bun run desktop:build` stays the development build that runs the daemon from the repo.
// `--dmg` (`bun run dmg:build`) also makes the DMG with the read-me (T56, see dmg.ts).

import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { addReadMe, findDmg } from "./dmg";
import { desktopDir, repoRoot, run, tauriEnv, withoutSigningEnv } from "./tauri";

/** The Bun the compiled daemon is made with. Change it on purpose, after a test. */
export const BUN_VERSION = "1.3.14";
/** Tauri wants the sidecar named for the target; this Mac builds for its own. */
const TARGET = "aarch64-apple-darwin";

const tauriDir = join(desktopDir, "src-tauri");
/** Its own Cargo target folder, so this build and `desktop:build` keep separate apps. */
export const TARGET_DIR = join(tauriDir, "target", "self-contained");
/** Where the sidecar and the resources are put together. tauri.app.conf.json reads it. */
export const STAGE_DIR = join(tauriDir, "target", "app-stage");
/** Where a build into Cargo folder `dir` leaves the app. */
export function appPathIn(dir: string): string {
  return join(dir, "release", "bundle", "macos", "KivoBot.app");
}
export const APP_PATH = appPathIn(TARGET_DIR);
/** Where Tauri writes the DMG: KivoBot_<version>_aarch64.dmg. */
export const DMG_DIR = join(TARGET_DIR, "release", "bundle", "dmg");

/** The app's version: tauri.conf.json is where the bundle takes it from. */
export function appVersion(): string {
  const config = JSON.parse(readFileSync(join(tauriDir, "tauri.conf.json"), "utf8"));
  return String(config.version);
}

/**
 * `--target-dir <folder>`: another Cargo folder than TARGET_DIR. The update test (T57) builds
 * its test apps there, so a test build never sits where the normal app is expected.
 */
export function targetDir(argv: readonly string[]): string {
  const at = argv.indexOf("--target-dir");
  const next = at === -1 ? undefined : argv[at + 1];
  return next === undefined ? TARGET_DIR : resolve(next);
}

/** playwright-core's own folder. It loads from the resources, not from the compiled daemon. */
const PLAYWRIGHT_DIR = dirname(
  Bun.resolveSync("playwright-core/package.json", join(repoRoot, "packages", "screen")),
);

/** Each resource: where it comes from in the repo, where it goes, and what to leave out. */
export const RESOURCES: ReadonlyArray<{
  from: string;
  to: string;
  keep?: (name: string) => boolean;
}> = [
  { from: "apps/web/dist", to: "web" },
  {
    // The SQL files and the journal. The snapshots are only for drizzle-kit.
    from: "packages/store/src/generated/migrations",
    to: "migrations",
    keep: (name) => !name.endsWith("_snapshot.json"),
  },
  {
    // The live/ scripts are for the live tests only.
    from: "packages/app-mac/src/scripts",
    to: "mac-scripts",
    keep: (name) => name !== "live",
  },
  { from: "packages/app-mac/eventkit", to: "eventkit" },
  {
    // The Screen feature's browser driver (T42), with its licence. Not its type files.
    from: PLAYWRIGHT_DIR,
    to: "playwright-core",
    keep: (name) => name !== "types" && !name.endsWith(".d.ts"),
  },
];

function stageResources(): void {
  const root = join(STAGE_DIR, "kivobot-files");
  rmSync(root, { recursive: true, force: true });
  for (const resource of RESOURCES) {
    const from = resolve(repoRoot, resource.from);
    if (!existsSync(from)) throw new Error(`Missing ${resource.from}.`);
    const keep = resource.keep;
    cpSync(from, join(root, resource.to), {
      recursive: true,
      dereference: true,
      filter: (src) => keep === undefined || keep(src.slice(src.lastIndexOf("/") + 1)),
    });
  }
}

function folderBytes(path: string): number {
  const info = statSync(path);
  if (!info.isDirectory()) return info.size;
  return readdirSync(path).reduce((sum, name) => sum + folderBytes(join(path, name)), 0);
}

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

/**
 * The environment for `tauri build` in the self-contained build. It has no APPLE_* and no
 * TAURI_SIGNING_* variable: with APPLE_SIGNING_IDENTITY set, Tauri would sign with that
 * identity instead of ad hoc, and with the Apple login variables it would notarise.
 */
export function buildEnv(
  base: Record<string, string | undefined>,
  dmg: boolean,
  cargoDir: string = TARGET_DIR,
): Record<string, string | undefined> {
  // Rust writes the full path of each source file into the program (panic messages), and
  // those paths sit under the home folder: ~/.cargo and this repository. The remap writes
  // `~` instead, so the app does not name whoever built it. 0x1f separates the flags.
  const rustFlags = [
    ...(base.RUSTFLAGS ?? "").split(/\s+/).filter(Boolean),
    `--remap-path-prefix=${homedir()}=~`,
  ];
  return {
    ...withoutSigningEnv(base),
    CARGO_TARGET_DIR: cargoDir,
    KIVOBOT_BAKE_REPO: "0",
    CARGO_ENCODED_RUSTFLAGS: rustFlags.join("\x1f"),
    // The DMG step skips the Finder AppleScript when CI is set (see dmg.ts).
    ...(dmg ? { CI: "true" } : {}),
  };
}

/**
 * `--config <file>` (repeatable): more Tauri config merged on top of tauri.app.conf.json.
 * The update test (T57) uses it for its test builds: another version, a test identifier, and
 * a local update address.
 */
export function extraConfigs(argv: readonly string[]): string[] {
  const out: string[] = [];
  argv.forEach((arg, i) => {
    const next = argv[i + 1];
    if (arg === "--config" && next !== undefined) out.push("--config", resolve(next));
  });
  return out;
}

if (import.meta.main) {
  if (Bun.version !== BUN_VERSION) {
    console.error(
      `app:build makes the daemon with Bun ${BUN_VERSION}, but this is Bun ${Bun.version}. ` +
        "Install that version, or change BUN_VERSION in apps/desktop/src/app-build.ts after a test.",
    );
    process.exit(1);
  }
  const dmg = process.argv.includes("--dmg");
  const started = performance.now();
  const cargoDir = targetDir(process.argv.slice(2));
  const app = appPathIn(cargoDir);
  const env = buildEnv(tauriEnv(), dmg, cargoDir);

  await run(["bun", "run", "build"], repoRoot);
  mkdirSync(STAGE_DIR, { recursive: true });
  const sidecar = join(STAGE_DIR, `kivobotd-${TARGET}`);
  await run(
    [
      "bun",
      "build",
      "--compile",
      "--minify",
      // The app runs the daemon in the home folder. Without these two, a bunfig.toml there
      // could preload code into the daemon and a .env could set its variables.
      "--no-compile-autoload-bunfig",
      "--no-compile-autoload-dotenv",
      "--target=bun-darwin-arm64",
      "--external",
      "playwright-core",
      join(repoRoot, "apps/daemon/src/app-main.ts"),
      "--outfile",
      sidecar,
    ],
    repoRoot,
  );
  stageResources();
  rmSync(app, { recursive: true, force: true });
  if (dmg) rmSync(join(cargoDir, "release", "bundle", "dmg"), { recursive: true, force: true });
  await run(
    [
      "bunx",
      "tauri",
      "build",
      "--bundles",
      dmg ? "app,dmg" : "app",
      "--config",
      join(tauriDir, "tauri.app.conf.json"),
      ...extraConfigs(process.argv.slice(2)),
    ],
    desktopDir,
    env,
  );

  if (!existsSync(join(app, "Contents", "MacOS", "kivobotd"))) {
    console.error(`The build finished but ${app} has no Contents/MacOS/kivobotd.`);
    process.exit(1);
  }
  await run(["codesign", "--verify", "--deep", "--strict", app], repoRoot);
  console.log(`\nKivoBot.app (self-contained): ${app}`);
  console.log(`Size: ${mb(folderBytes(app))} (daemon ${mb(statSync(sidecar).size)})`);
  if (dmg) {
    const image = findDmg(DMG_DIR);
    addReadMe(image, appVersion(), join(STAGE_DIR, "dmg-work"));
    console.log(`DMG: ${image}`);
    console.log(`DMG size: ${mb(statSync(image).size)}`);
  }
  const seconds = ((performance.now() - started) / 1000).toFixed(0);
  console.log(`Build time: ${seconds} s`);
  console.log(`Open it with: open "${app}"`);
}

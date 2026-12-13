// The DMG (M3, T56). Tauri's bundler makes it from the self-contained app: the app, a link to
// /Applications, and the volume icon. It runs with CI=true, which makes the bundler skip the
// Finder AppleScript that lays out the window: that script needs Automation permission for
// Finder, and a build must not ask for it. The window then shows plain icon view.
//
// Tauri has no option for extra files in the DMG, so `addReadMe` opens the finished image
// read-write with hdiutil, copies the read-me in, and compresses it again.

import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { desktopDir } from "./tauri";

export const READ_ME_NAME = "Read me first.txt";
export const READ_ME_SOURCE = join(desktopDir, "dmg", READ_ME_NAME);
/** LZMA. Smaller than Tauri's UDZO (zlib); opens on macOS 10.15 and later, and the app needs 13. */
export const DMG_FORMAT = "ULMO";

/** The read-me with the version filled in. */
export function readMeText(version: string): string {
  return readFileSync(READ_ME_SOURCE, "utf8").replaceAll("{version}", version);
}

/** Runs a command; throws with its output when it fails. */
function sh(cmd: string[]): string {
  const out = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe" });
  if (out.exitCode !== 0) {
    throw new Error(
      `${cmd.join(" ")} failed (exit ${out.exitCode}): ${out.stderr.toString().trim()}`,
    );
  }
  return out.stdout.toString();
}

/** The one .dmg Tauri wrote into a folder. */
export function findDmg(folder: string): string {
  const found = existsSync(folder) ? readdirSync(folder).filter((n) => n.endsWith(".dmg")) : [];
  if (found.length !== 1) {
    throw new Error(`Expected one .dmg in ${folder}, found ${found.length}.`);
  }
  return join(folder, found[0] ?? "");
}

/** The mount points this process attached and has not detached yet. */
const attached = new Set<string>();
let watching = false;

/** Detaches everything this process still has attached. Returns the ones that would not go. */
export function detachAll(): string[] {
  const stuck: string[] = [];
  for (const mountPoint of [...attached]) {
    try {
      detach(mountPoint);
    } catch {
      stuck.push(mountPoint);
    }
  }
  return stuck;
}

/** On Ctrl-C or a stop signal, detach what this process attached, then end. */
function watchSignals(): void {
  if (watching) return;
  watching = true;
  for (const [signal, code] of [
    ["SIGINT", 130],
    ["SIGTERM", 143],
  ] as const) {
    process.on(signal, () => {
      const stuck = detachAll();
      for (const mountPoint of stuck) console.error(`Could not detach ${mountPoint}.`);
      process.exit(code);
    });
  }
}

/** True when a volume is mounted at this folder: it is on another device than its parent. */
export function isMounted(mountPoint: string): boolean {
  if (!existsSync(mountPoint)) return false;
  return statSync(mountPoint).dev !== statSync(dirname(mountPoint)).dev;
}

/**
 * Attaches a disk image at a mount point of our own, not in /Volumes, and without showing it
 * in the Finder. Always pair it with `detach`.
 */
export function attach(image: string, mountPoint: string, readOnly: boolean): void {
  mkdirSync(mountPoint, { recursive: true });
  watchSignals();
  // Listed before the call: a signal can arrive while hdiutil is still attaching.
  attached.add(mountPoint);
  try {
    sh([
      "/usr/bin/hdiutil",
      "attach",
      image,
      ...(readOnly ? ["-readonly"] : []),
      "-nobrowse",
      "-noautoopen",
      "-noverify",
      "-mountpoint",
      mountPoint,
    ]);
  } catch (error) {
    if (isMounted(mountPoint)) detach(mountPoint);
    else attached.delete(mountPoint);
    throw error;
  }
}

/** Detaches; tries once more with -force when something still had it open. */
export function detach(mountPoint: string): void {
  try {
    sh(["/usr/bin/hdiutil", "detach", mountPoint, "-quiet"]);
  } catch {
    if (isMounted(mountPoint)) {
      Bun.sleepSync(1_000);
      sh(["/usr/bin/hdiutil", "detach", mountPoint, "-force", "-quiet"]);
    }
  }
  attached.delete(mountPoint);
}

/**
 * Detaches a volume an earlier run left at this mount point (a crash, or a kill that could
 * not be caught). Without it, removing the folder would delete files inside that volume.
 */
export function detachStale(mountPoint: string): boolean {
  if (!isMounted(mountPoint)) return false;
  detach(mountPoint);
  return true;
}

/** Adds the read-me to the DMG Tauri made, and compresses it with DMG_FORMAT. In place. */
export function addReadMe(dmg: string, version: string, workDir: string): void {
  detachStale(join(workDir, "mnt"));
  rmSync(workDir, { recursive: true, force: true });
  mkdirSync(workDir, { recursive: true });
  const writable = join(workDir, "rw.dmg");
  const mountPoint = join(workDir, "mnt");
  const text = join(workDir, READ_ME_NAME);
  writeFileSync(text, readMeText(version));
  sh(["/usr/bin/hdiutil", "convert", dmg, "-quiet", "-format", "UDRW", "-o", writable]);
  // Tauri's bundler leaves 20 MB free in the image, so the read-me fits without a resize.
  attach(writable, mountPoint, false);
  try {
    // macOS also writes a .fseventsd folder (file events inside this volume) when it unmounts
    // the image. Deleting it first does not help; release:check allows it.
    copyFileSync(text, join(mountPoint, READ_ME_NAME));
  } finally {
    detach(mountPoint);
  }
  const packed = join(workDir, "packed.dmg");
  sh(["/usr/bin/hdiutil", "convert", writable, "-quiet", "-format", DMG_FORMAT, "-o", packed]);
  sh(["/usr/bin/hdiutil", "verify", "-quiet", packed]);
  rmSync(dmg);
  copyFileSync(packed, dmg);
  try {
    rmSync(workDir, { recursive: true, force: true });
  } catch (error) {
    // The DMG is done. Left-over work files are removed at the start of the next build.
    console.error(`Could not remove ${workDir}: ${(error as Error).message}`);
  }
}

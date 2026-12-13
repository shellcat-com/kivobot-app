// Which file KivoBot may start as a program's own updater (M2, T51, ADR 0024). `claude update`
// runs the file the provider was found at. A bot can write files, so a file in a place a bot
// or any other account can write is never started: it may not be the program at all.

import { realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { sep } from "node:path";

/** The owner and the permission bits of a file. */
export interface FileFacts {
  uid: number;
  mode: number;
}

export interface TrustInput {
  /** Folders no updater may sit in: bot workspaces, the data folder, temporary folders. */
  forbidden: readonly string[];
  /** The account KivoBot runs as. null: this system has no such number (Windows). */
  uid: number | null;
  /** The real file behind a path. Throws when it cannot be read. */
  real?: (path: string) => string;
  /** The file's owner and mode, or null when it cannot be read. */
  facts?: (path: string) => FileFacts | null;
}

/** Folders any account on the Mac may write to. */
export const TEMP_DIRS = [
  "/tmp",
  "/var/tmp",
  "/var/folders",
  "/private/tmp",
  "/private/var/tmp",
  "/private/var/folders",
] as const;

/** The temporary folders of this system, with this process's own. */
export function tempDirs(): string[] {
  return [...TEMP_DIRS, tmpdir()];
}

const systemReal = (path: string): string => realpathSync(path);

const systemFacts = (path: string): FileFacts | null => {
  try {
    const s = statSync(path);
    return s.isFile() ? { uid: s.uid, mode: s.mode } : null;
  } catch {
    return null;
  }
};

/** True when `path` is `folder` or anywhere under it. Both are full paths. */
export function inside(path: string, folder: string): boolean {
  const root = folder.replace(/[\\/]+$/, "");
  if (root === "") return false;
  return path === root || path.startsWith(`${root}/`) || path.startsWith(`${root}${sep}`);
}

/**
 * Why the file at `binaryPath` may not run as an updater, or null when it may. It may run
 * when the path and the real file behind it are outside every forbidden folder, the real
 * file belongs to the user or to root, and no group or other account may write to it.
 */
export function updaterRefusal(binaryPath: string, input: TrustInput): string | null {
  const real = input.real ?? systemReal;
  const facts = input.facts ?? systemFacts;
  let realPath: string;
  try {
    realPath = real(binaryPath);
  } catch {
    return "KivoBot could not read the program's file.";
  }
  const folders = input.forbidden.flatMap((folder) => {
    try {
      return [folder, real(folder)];
    } catch {
      return [folder];
    }
  });
  for (const folder of folders) {
    if (inside(realPath, folder) || inside(binaryPath, folder)) {
      return "The program is in a folder a bot or another program can write to, so KivoBot does not run its updater.";
    }
  }
  if (input.uid === null) return null;
  const found = facts(realPath);
  if (!found) return "KivoBot could not read the program's file.";
  if (found.uid !== input.uid && found.uid !== 0) {
    return "The program's file belongs to another account, so KivoBot does not run its updater.";
  }
  if ((found.mode & 0o022) !== 0) {
    return "Other accounts can change the program's file, so KivoBot does not run its updater.";
  }
  return null;
}

/** The account this process runs as, or null on a system without one (Windows). */
export function ownUid(): number | null {
  return typeof process.getuid === "function" ? process.getuid() : null;
}

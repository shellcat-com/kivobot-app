import {
  closeSync,
  constants,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readSync,
  realpathSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { extname, join, sep } from "node:path";

// Files a bot's browser puts in its workspace (M2, T42 review): downloads in downloads/ and
// screenshots in screenshots/. A page chooses names and contents, and the workspace belongs to
// the bot, so nothing here follows a link: the folder must be a real folder inside the real
// workspace, and each file is created new, never written through an existing name or link.

export const FILE_LIMITS = {
  /** The largest file saved: 200 MB. A bigger download is dropped. */
  bytes: 200 * 1024 * 1024,
  /** Files one folder may hold before nothing more is saved there. */
  perFolder: 500,
} as const;

/** Why a file was not saved, in words for the bot. */
export class FileRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "FileRefused";
  }
}

/**
 * The workspace's `sub` folder, made if it is missing. Refused when it is a link, not a
 * folder, outside the real workspace, or already full.
 */
export function workspaceFolder(
  workspace: string,
  sub: "downloads" | "screenshots",
  perFolder: number = FILE_LIMITS.perFolder,
): string {
  let root: string;
  try {
    root = realpathSync(workspace);
  } catch {
    throw new FileRefused("Your workspace folder is missing, so nothing was saved.");
  }
  const dir = join(root, sub);
  let info = lstatSync(dir, { throwIfNoEntry: false });
  if (!info) {
    try {
      mkdirSync(dir);
    } catch {
      throw new FileRefused(`${sub}/ could not be made in your workspace, so nothing was saved.`);
    }
    info = lstatSync(dir);
  }
  if (info.isSymbolicLink() || !info.isDirectory() || realpathSync(dir) !== dir) {
    throw new FileRefused(
      `${sub}/ in your workspace is a link or not a plain folder, so nothing was saved there.`,
    );
  }
  if (!dir.startsWith(root + sep)) {
    throw new FileRefused(`${sub}/ is outside your workspace, so nothing was saved there.`);
  }
  if (readdirSync(dir).length >= perFolder) {
    throw new FileRefused(
      `${sub}/ in your workspace already holds ${perFolder} files. Nothing more is saved there until some are removed.`,
    );
  }
  return dir;
}

const CREATE_NEW = constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW;
const CHUNK = 1024 * 1024;

/** Opens a new file under a free name: "a.pdf", then "a (2).pdf", and so on. */
function createNew(dir: string, name: string): { fd: number; name: string } {
  const ext = extname(name);
  const stem = name.slice(0, name.length - ext.length);
  for (let i = 1; i <= 1000; i++) {
    const candidate = i === 1 ? name : `${stem} (${i})${ext}`;
    try {
      return { fd: openSync(join(dir, candidate), CREATE_NEW, 0o644), name: candidate };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  }
  throw new FileRefused("No free file name was found, so nothing was saved.");
}

/**
 * Copies `source` (a scratch file of the daemon, or bytes) into `dir` as a new file named
 * `name` or the next free variant. Returns the name used. Over `maxBytes`, nothing is kept.
 */
export function copyIn(
  dir: string,
  name: string,
  source: string | Uint8Array,
  maxBytes: number = FILE_LIMITS.bytes,
): string {
  const tooBig = () =>
    new FileRefused(
      `The file is larger than ${Math.round(maxBytes / 1024 / 1024)} MB, so it was not saved.`,
    );
  if (typeof source === "string") {
    const info = lstatSync(source);
    if (!info.isFile())
      throw new FileRefused("The download is not a plain file, so it was not saved.");
    if (info.size > maxBytes) throw tooBig();
  } else if (source.byteLength > maxBytes) {
    throw tooBig();
  }
  const out = createNew(dir, name);
  const path = join(dir, out.name);
  let written = 0;
  try {
    if (typeof source === "string") {
      const input = openSync(source, constants.O_RDONLY | constants.O_NOFOLLOW);
      try {
        const buf = Buffer.alloc(CHUNK);
        for (;;) {
          const n = readSync(input, buf, 0, CHUNK, null);
          if (n === 0) break;
          written += n;
          if (written > maxBytes) throw tooBig();
          writeSync(out.fd, buf, 0, n);
        }
      } finally {
        closeSync(input);
      }
    } else {
      writeSync(out.fd, source);
    }
    closeSync(out.fd);
    return out.name;
  } catch (error) {
    try {
      closeSync(out.fd);
    } catch {
      // Already closed.
    }
    unlinkSync(path);
    throw error;
  }
}

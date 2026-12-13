import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { PAGE_KINDS, PAGE_LIMITS, PAGE_STATUSES, PageVersionSchema } from "@kivobot/contracts";
import type { LiveFile, Located, PageFiles, PageOthers, PageRecord } from "@kivobot/core/pages";
import { tildePath } from "../config";
import { otherFileMax, otherFileType, safePart } from "./types";

// The page file store (M2, T50): `<data>/pages/<botId>/pages.json` lists a bot's pages and
// versions, and `<data>/pages/<botId>/<pageId>/v<N>.<ext>` holds each version's copy. An HTML
// page's other files (scripts, styles, pictures) are copied beside it, in `v<N>.files/`, when
// the version is saved, so nothing is read from the bot's folder after that. Files in a
// workspace are read without following links: every folder on the way is checked, the file is
// opened with O_NOFOLLOW, and the way is checked again once it is open, so a page never copies
// a file from outside the bot's folder, even when the bot swaps a folder for a link meanwhile.

const SAFE_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const SAFE_EXT = /^[a-z0-9]{1,10}$/;
const MANIFEST = "pages.json";

/** A bot or page id that is safe as a folder name. Throws for anything else. */
function safeId(id: string): string {
  if (!SAFE_ID.test(id)) throw new Error(`not a safe id: ${id}`);
  return id;
}

/** Reads a regular file without following a link at its last step. At most `max` bytes. */
export function readNoFollow(
  full: string,
  max: number = PAGE_LIMITS.binaryBytes,
): Uint8Array<ArrayBuffer> {
  // O_NONBLOCK: opening a named pipe must not wait for a writer.
  const fd = openSync(full, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    return readOpen(fd, max);
  } finally {
    closeSync(fd);
  }
}

function readOpen(fd: number, max: number): Uint8Array<ArrayBuffer> {
  const info = fstatSync(fd);
  if (!info.isFile()) throw new Error("not a file");
  if (info.size > max) throw new Error("too big");
  const out = new Uint8Array(info.size);
  let done = 0;
  while (done < info.size) {
    const n = readSync(fd, out, done, info.size - done, done);
    if (n === 0) break;
    done += n;
  }
  return done === info.size ? out : out.subarray(0, done);
}

/**
 * Reads a regular file at `rel` below `root`, for files in a bot's folder. The last step is
 * opened with O_NOFOLLOW. Then, with the file open, every step is checked again, and the file
 * at the end of that link-free way must be the one that is open (same device and inode). A
 * folder swapped for a link between the first check and the open is caught here.
 */
export function readInside(
  root: string,
  rel: string,
  max: number = PAGE_LIMITS.binaryBytes,
): Uint8Array<ArrayBuffer> {
  const full = join(root, ...rel.split("/"));
  const fd = openSync(full, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const open = fstatSync(fd);
    const found = walk(root, rel);
    if (!found.ok) throw new Error(`not inside: ${found.problem}`);
    if (found.ino !== open.ino || found.dev !== open.dev) throw new Error("the file moved");
    return readOpen(fd, max);
  } finally {
    closeSync(fd);
  }
}

/**
 * Checks each step of `rel` below `root` without following links. "ok" with the file's size and
 * change time for a regular file; otherwise why not.
 */
export function walk(
  root: string,
  rel: string,
):
  | { ok: true; full: string; bytes: number; mtimeMs: number; ino: number; dev: number }
  | { ok: false; problem: "link" | "missing" | "folder" } {
  const parts = rel.split("/");
  if (parts.some((p) => p === "" || p === "." || p === ".."))
    return { ok: false, problem: "missing" };
  let current = root;
  for (let i = 0; i < parts.length; i++) {
    current = join(current, parts[i] as string);
    let info: ReturnType<typeof lstatSync>;
    try {
      info = lstatSync(current);
    } catch {
      return { ok: false, problem: "missing" };
    }
    if (info.isSymbolicLink()) return { ok: false, problem: "link" };
    const last = i === parts.length - 1;
    if (!last && !info.isDirectory()) return { ok: false, problem: "missing" };
    if (last) {
      if (info.isDirectory()) return { ok: false, problem: "folder" };
      if (!info.isFile()) return { ok: false, problem: "missing" };
      return {
        ok: true,
        full: current,
        bytes: info.size,
        mtimeMs: info.mtimeMs,
        ino: info.ino,
        dev: info.dev,
      };
    }
  }
  return { ok: false, problem: "missing" };
}

/** True when every step of `rel` below `root` is a real folder, not a link. "" is the root. */
function folderInside(root: string, rel: string): boolean {
  let current = root;
  for (const part of rel === "" ? [] : rel.split("/")) {
    current = join(current, part);
    try {
      const info = lstatSync(current);
      if (info.isSymbolicLink() || !info.isDirectory()) return false;
    } catch {
      return false;
    }
  }
  return true;
}

/** One of an HTML page's other files. `rel` is relative to the page's folder. */
export interface OtherFile {
  rel: string;
  bytes: number;
  mtimeMs: number;
}

/** The most the other files of one version may hold together. */
export const OTHERS_BYTES = PAGE_LIMITS.binaryBytes;
/** How many folder entries are looked at before the search for other files stops. */
const OTHERS_SCAN = 2000;

/**
 * The other files an HTML page takes with it: regular files in the page's folder and below,
 * nearest folders first and by name in each. No links, no hidden files or folders, only the
 * types the pages origin serves, each within the page limits, at most 50 files and 20 MB
 * together. `pageRel` is the page's path in the workspace.
 */
export function pageOthers(workspace: string, pageRel: string): OtherFile[] {
  const slash = pageRel.lastIndexOf("/");
  const base = slash < 0 ? "" : pageRel.slice(0, slash);
  const pageName = pageRel.slice(slash + 1);
  const out: OtherFile[] = [];
  const queue: string[] = [""];
  let scanned = 0;
  let total = 0;
  while (queue.length > 0 && out.length < PAGE_LIMITS.htmlFolderFiles && scanned < OTHERS_SCAN) {
    const dir = queue.shift() as string;
    const dirRel = [base, dir].filter((p) => p !== "").join("/");
    if (!folderInside(workspace, dirRel)) continue;
    const dirFull = dirRel === "" ? workspace : join(workspace, ...dirRel.split("/"));
    let names: string[];
    try {
      names = readdirSync(dirFull).sort();
    } catch {
      continue;
    }
    for (const name of names) {
      if (out.length >= PAGE_LIMITS.htmlFolderFiles || scanned >= OTHERS_SCAN) break;
      scanned += 1;
      if (!safePart(name)) continue;
      const rel = dir === "" ? name : `${dir}/${name}`;
      let info: ReturnType<typeof lstatSync>;
      try {
        info = lstatSync(join(dirFull, name));
      } catch {
        continue;
      }
      if (info.isSymbolicLink()) continue;
      if (info.isDirectory()) {
        queue.push(rel);
        continue;
      }
      if (!info.isFile() || rel === pageName) continue;
      const type = otherFileType(name);
      if (type === null || info.size > otherFileMax(type)) continue;
      if (total + info.size > OTHERS_BYTES) continue;
      total += info.size;
      out.push({ rel, bytes: info.size, mtimeMs: info.mtimeMs });
    }
  }
  return out;
}

function othersOf(list: readonly OtherFile[]): PageOthers {
  if (list.length === 0) return { signature: "", bytes: 0 };
  const hash = createHash("sha256");
  let bytes = 0;
  for (const file of list) {
    hash.update(`${file.rel}\0${file.bytes}\0${file.mtimeMs}\n`);
    bytes += file.bytes;
  }
  return { signature: hash.digest("hex"), bytes };
}

/** `path` as a path relative to `root` with `/` between folders, or null when it is outside. */
export function insideRel(root: string, path: string): string | null {
  const roots = [resolve(root)];
  try {
    const real = realpathSync(root);
    if (!roots.includes(real)) roots.push(real);
  } catch {
    // The folder is not there yet: only the path as given.
  }
  for (const base of roots) {
    const full = isAbsolute(path) ? resolve(path) : resolve(base, path);
    const rel = relative(base, full);
    if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) continue;
    return rel.split(sep).join("/");
  }
  return null;
}

function isRecord(value: unknown): value is PageRecord {
  if (typeof value !== "object" || value === null) return false;
  const r = value as Partial<PageRecord>;
  return (
    typeof r.id === "string" &&
    SAFE_ID.test(r.id) &&
    typeof r.itemId === "string" &&
    typeof r.botId === "string" &&
    typeof r.path === "string" &&
    typeof r.fileName === "string" &&
    typeof r.title === "string" &&
    typeof r.summary === "string" &&
    typeof r.ext === "string" &&
    SAFE_EXT.test(r.ext) &&
    (PAGE_KINDS as readonly string[]).includes(r.kind as string) &&
    (PAGE_STATUSES as readonly string[]).includes(r.status as string) &&
    Array.isArray(r.versions) &&
    r.versions.length > 0 &&
    r.versions.every((v) => PageVersionSchema.safeParse(v).success)
  );
}

export class PageStore implements PageFiles {
  readonly root: string;

  constructor(dataDir: string) {
    this.root = join(dataDir, "pages");
  }

  private botDir(botId: string): string {
    return join(this.root, safeId(botId));
  }

  locate(workspace: string, path: string): Located {
    const rel = insideRel(workspace, path.trim());
    if (rel === null) return { ok: false, problem: "outside" };
    const found = walk(workspace, rel);
    if (!found.ok) return found;
    return { ok: true, rel, full: found.full, bytes: found.bytes, mtimeMs: found.mtimeMs };
  }

  stat(workspace: string, rel: string): LiveFile | null {
    const found = walk(workspace, rel);
    return found.ok
      ? { workspace, rel, full: found.full, bytes: found.bytes, mtimeMs: found.mtimeMs }
      : null;
  }

  sha256(file: LiveFile): string {
    return createHash("sha256").update(readInside(file.workspace, file.rel)).digest("hex");
  }

  others(workspace: string, rel: string): PageOthers {
    return othersOf(pageOthers(workspace, rel));
  }

  saveVersion(
    botId: string,
    pageId: string,
    version: number,
    ext: string,
    file: LiveFile,
    withOthers: boolean,
  ) {
    const data = readInside(file.workspace, file.rel);
    const dest = this.versionPath(botId, pageId, version, ext);
    mkdirSync(join(this.botDir(botId), safeId(pageId)), { recursive: true });
    const tmp = `${dest}.tmp`;
    writeFileSync(tmp, data, { mode: 0o600 });
    renameSync(tmp, dest);
    const others = withOthers ? this.copyOthers(botId, pageId, version, file) : othersOf([]);
    return { bytes: data.length, sha256: createHash("sha256").update(data).digest("hex"), others };
  }

  /** Copies an HTML page's other files beside its version. A file that cannot be read is left out. */
  private copyOthers(botId: string, pageId: string, version: number, file: LiveFile): PageOthers {
    const dir = this.othersPath(botId, pageId, version);
    rmSync(dir, { recursive: true, force: true });
    const slash = file.rel.lastIndexOf("/");
    const base = slash < 0 ? "" : file.rel.slice(0, slash);
    const copied: OtherFile[] = [];
    const listed = pageOthers(file.workspace, file.rel);
    for (const other of listed) {
      const type = otherFileType(other.rel);
      if (type === null) continue;
      try {
        const from = base === "" ? other.rel : `${base}/${other.rel}`;
        const data = readInside(file.workspace, from, otherFileMax(type));
        const dest = join(dir, ...other.rel.split("/"));
        mkdirSync(dirname(dest), { recursive: true, mode: 0o700 });
        writeFileSync(dest, data, { mode: 0o600 });
        copied.push(other);
      } catch {
        // Gone, a link now, or too big since the list was made: the version goes without it.
      }
    }
    // The signature is of what was found, so a file that cannot be read is not tried at every
    // run's end; the bytes are of what was kept.
    return { signature: othersOf(listed).signature, bytes: othersOf(copied).bytes };
  }

  deleteVersion(botId: string, pageId: string, version: number, ext: string): void {
    rmSync(this.versionPath(botId, pageId, version, ext), { force: true });
    rmSync(this.othersPath(botId, pageId, version), { recursive: true, force: true });
  }

  /** The folder that holds the other files of one HTML version. It may not exist. */
  othersPath(botId: string, pageId: string, version: number): string {
    if (!Number.isSafeInteger(version) || version < 1) throw new Error("not a version");
    return join(this.botDir(botId), safeId(pageId), `v${version}.files`);
  }

  versionPath(botId: string, pageId: string, version: number, ext: string): string {
    if (!Number.isSafeInteger(version) || version < 1) throw new Error("not a version");
    if (!SAFE_EXT.test(ext)) throw new Error("not a safe extension");
    return join(this.botDir(botId), safeId(pageId), `v${version}.${ext}`);
  }

  load(botId: string): PageRecord[] {
    let text: string;
    try {
      text = readFileSync(join(this.botDir(botId), MANIFEST), "utf8");
    } catch {
      return [];
    }
    const value = JSON.parse(text) as { pages?: unknown };
    const list = Array.isArray(value.pages) ? value.pages : [];
    return list.filter(isRecord).filter((r) => r.botId === botId);
  }

  save(botId: string, records: readonly PageRecord[]): void {
    const dir = this.botDir(botId);
    mkdirSync(dir, { recursive: true });
    const path = join(dir, MANIFEST);
    const tmp = `${path}.tmp`;
    writeFileSync(tmp, `${JSON.stringify({ version: 1, pages: records }, null, 2)}\n`, {
      mode: 0o600,
    });
    renameSync(tmp, path);
  }

  removeBot(botId: string): void {
    rmSync(this.botDir(botId), { recursive: true, force: true });
  }

  folderLabel(path: string): string {
    return tildePath(path);
  }
}

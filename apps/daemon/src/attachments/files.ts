import {
  closeSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  rmSync,
  type Stats,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve, sep } from "node:path";
import { ATTACHMENT_LIMITS, type Attachment, AttachmentSchema } from "@kivobot/contracts";
import { newId } from "@kivobot/core/ids";
import { cleanMime, cleanName, isImageMime, sniffImage, storedExtension } from "./sniff";

// Attachments on disk (T37). Each bot has a folder `<data>/attachments/<botId>/`. An upload
// is two files: `<id><ext>`, the bytes, and `<id>.json`, the `Attachment` and whether it was
// sent. Callers name an attachment by its id only. An id is checked against a strict pattern
// before it touches a path, and every path is checked to stay inside the bot's folder.
// Links are never followed: a bot folder, a meta file, or a stored copy that is a link is
// treated as missing.
//
// Unsent uploads older than a day are swept at start, with the folders of deleted bots.

/** Why an attachment was refused. The web app words each one. */
export type AttachmentProblem = "too_big" | "too_many" | "wrong_type" | "not_found" | "sent";

export class AttachmentError extends Error {
  constructor(
    readonly problem: AttachmentProblem,
    message: string,
  ) {
    super(message);
    this.name = "AttachmentError";
  }
}

/** A bot id as the store makes them, and nothing that could leave the folder. */
const BOT_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
/** An attachment id: a ULID, as `newId` makes them. */
const ATTACHMENT_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

/** An upload not sent within this time is removed at the next start. */
export const UNSENT_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** lstat, or null when the path is missing. */
function lstatOrNull(path: string): Stats | null {
  try {
    return lstatSync(path);
  } catch {
    return null;
  }
}

/** The first `n` bytes of a plain file. */
function head(path: string, n: number): Buffer {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(n);
    const read = readSync(fd, buf, 0, n, 0);
    return buf.subarray(0, read);
  } finally {
    closeSync(fd);
  }
}

export function isAttachmentId(id: string): boolean {
  return ATTACHMENT_ID.test(id);
}

export function isBotFolderId(id: string): boolean {
  return BOT_ID.test(id);
}

interface Meta {
  attachment: Attachment;
  sent: boolean;
}

export class AttachmentFiles {
  private readonly base: string;

  constructor(
    private readonly dataDir: string,
    private readonly now: () => number = Date.now,
  ) {
    this.base = resolve(dataDir, "attachments");
  }

  /** The bot's folder. Throws for an id that is not safe as a folder name. */
  folder(botId: string): string {
    if (!isBotFolderId(botId)) throw new AttachmentError("not_found", "No such bot.");
    return this.inside(join(this.base, botId), this.base);
  }

  /**
   * Stores an upload. An image is one whose bytes are a PNG, JPEG, GIF, or WebP. A file
   * whose browser type says one of those, but whose bytes are not, is refused as the wrong
   * type. Anything else is kept as a file.
   */
  save(input: { botId: string; name: string; mime: string | null; data: Uint8Array }): Attachment {
    if (input.data.byteLength > ATTACHMENT_LIMITS.fileBytes) {
      throw new AttachmentError("too_big", "The file is larger than 20 MB.");
    }
    const claimed = cleanMime(input.mime);
    const image = sniffImage(input.data.subarray(0, 16));
    if (!image && isImageMime(claimed)) {
      throw new AttachmentError("wrong_type", "The file says it is an image, but it is not.");
    }
    const name = cleanName(input.name, ATTACHMENT_LIMITS.name);
    const { id, file, path } = this.reserve(input.botId, storedExtension(name, image));
    const tmp = `${file}.part`;
    writeFileSync(tmp, input.data, { mode: 0o600 });
    renameSync(tmp, file);
    return this.record(input.botId, {
      id,
      name,
      kind: image ? "image" : "file",
      mime: image ?? claimed,
      bytes: input.data.byteLength,
      path,
    });
  }

  /**
   * A new id and the full path for its bytes, for a writer that makes the file itself, such
   * as screencapture. `adopt` then records it.
   */
  reserve(botId: string, ext: string): { id: string; file: string; path: string } {
    const folder = this.folder(botId);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    const id = newId(this.now());
    const safeExt = /^\.[a-z0-9]{1,10}$/.test(ext) ? ext : "";
    return {
      id,
      file: this.inside(join(folder, `${id}${safeExt}`), folder),
      path: `attachments/${botId}/${id}${safeExt}`,
    };
  }

  /** Records a picture `reserve` gave the path for. Null when no usable image is there. */
  adopt(botId: string, reserved: { id: string; file: string; path: string }, name: string) {
    const info = lstatOrNull(reserved.file);
    if (!info) return null;
    // The size first, then only the first bytes: a huge or odd file is never read whole.
    const usable = info.isFile() && info.size > 0 && info.size <= ATTACHMENT_LIMITS.fileBytes;
    const image = usable ? sniffImage(head(reserved.file, 16)) : null;
    if (!image) {
      rmSync(reserved.file, { force: true });
      return null;
    }
    const bytes = info.size;
    return this.record(botId, {
      id: reserved.id,
      name,
      kind: "image",
      mime: image,
      bytes,
      path: reserved.path,
    });
  }

  /** Removes a reserved file that will not be recorded. */
  discard(reserved: { file: string }): void {
    rmSync(this.inside(reserved.file, this.base), { force: true });
  }

  /** The attachment with this id in the bot's folder, or null. */
  get(botId: string, id: string): (Meta & { file: string }) | null {
    if (!isAttachmentId(id) || !isBotFolderId(botId)) return null;
    const folder = this.folder(botId);
    if (!lstatOrNull(folder)?.isDirectory()) return null;
    const metaFile = join(folder, `${id}.json`);
    // lstat: a link reports as a link, not a file, so it is never followed.
    if (!lstatOrNull(metaFile)?.isFile()) return null;
    try {
      const raw = JSON.parse(readFileSync(metaFile, "utf8")) as {
        attachment?: unknown;
        sent?: unknown;
      };
      const attachment = AttachmentSchema.parse(raw.attachment);
      if (attachment.id !== id || !attachment.path.startsWith(`attachments/${botId}/`)) return null;
      const file = this.fullPath(attachment);
      if (!lstatOrNull(file)?.isFile()) return null;
      return { attachment, sent: raw.sent === true, file };
    } catch {
      return null;
    }
  }

  /** The attachments a message names, in its order. Throws when one is missing or repeated. */
  resolve(botId: string, ids: readonly string[]): Attachment[] {
    if (ids.length > ATTACHMENT_LIMITS.perMessage) {
      throw new AttachmentError("too_many", "A message can carry at most 10 attachments.");
    }
    if (new Set(ids).size !== ids.length) {
      throw new AttachmentError("not_found", "The same attachment is named twice.");
    }
    return ids.map((id) => {
      const found = this.get(botId, id);
      if (!found)
        throw new AttachmentError("not_found", "An attachment is missing. Attach it again.");
      return found.attachment;
    });
  }

  /** Marks attachments as sent with a message, so they can no longer be removed. */
  markSent(botId: string, ids: readonly string[]): void {
    for (const id of ids) {
      const found = this.get(botId, id);
      if (found && !found.sent) this.writeMeta(botId, { attachment: found.attachment, sent: true });
    }
  }

  /** Deletes an attachment that was not sent. A sent one belongs to the chat and stays. */
  remove(botId: string, id: string): void {
    const found = this.get(botId, id);
    if (!found) throw new AttachmentError("not_found", "No such attachment.");
    if (found.sent) throw new AttachmentError("sent", "This attachment was sent. It stays.");
    rmSync(found.file, { force: true });
    rmSync(join(this.folder(botId), `${id}.json`), { force: true });
  }

  /** Removes a bot's folder and everything in it, when the bot is deleted. */
  removeBot(botId: string): void {
    if (!isBotFolderId(botId)) return;
    const folder = this.folder(botId);
    const info = lstatOrNull(folder);
    if (!info) return;
    if (info.isSymbolicLink()) unlinkSync(folder);
    else rmSync(folder, { recursive: true, force: true });
  }

  /**
   * At start: removes uploads never sent and older than `maxAgeMs`, leftover `.part` files,
   * and the folders of bots that no longer exist. Returns how many uploads and folders went.
   */
  sweep(
    botExists: (botId: string) => boolean,
    maxAgeMs = UNSENT_MAX_AGE_MS,
  ): { uploads: number; folders: number } {
    const swept = { uploads: 0, folders: 0 };
    if (!lstatOrNull(this.base)?.isDirectory()) return swept;
    const cutoff = this.now() - maxAgeMs;
    for (const entry of readdirSync(this.base)) {
      const path = join(this.base, entry);
      const info = lstatOrNull(path);
      if (!info) continue;
      if (!isBotFolderId(entry) || !info.isDirectory() || !botExists(entry)) {
        if (info.isSymbolicLink() || info.isFile()) unlinkSync(path);
        else rmSync(path, { recursive: true, force: true });
        swept.folders++;
        continue;
      }
      for (const name of readdirSync(path)) {
        const file = join(path, name);
        const fileInfo = lstatOrNull(file);
        if (!fileInfo || fileInfo.mtimeMs > cutoff) continue;
        if (name.endsWith(".part")) {
          rmSync(file, { force: true });
          continue;
        }
        const id = name.endsWith(".json") ? name.slice(0, -5) : null;
        if (!id || !isAttachmentId(id)) continue;
        const found = this.get(entry, id);
        if (found?.sent) continue;
        if (found) rmSync(found.file, { force: true });
        rmSync(file, { force: true });
        swept.uploads++;
      }
    }
    return swept;
  }

  /** The full path of the stored copy. Throws when the path would leave the attachments folder. */
  fullPath(attachment: Attachment): string {
    return this.inside(resolve(this.dataDir, attachment.path), this.base);
  }

  private record(botId: string, attachment: Attachment): Attachment {
    const parsed = AttachmentSchema.parse(attachment);
    this.writeMeta(botId, { attachment: parsed, sent: false });
    return parsed;
  }

  private writeMeta(botId: string, meta: Meta): void {
    const file = join(this.folder(botId), `${meta.attachment.id}.json`);
    writeFileSync(`${file}.part`, JSON.stringify(meta), { mode: 0o600 });
    renameSync(`${file}.part`, file);
  }

  private inside(path: string, root: string): string {
    const full = resolve(path);
    if (full !== root && !full.startsWith(root + sep)) {
      throw new AttachmentError("not_found", "That path is outside the attachments folder.");
    }
    return full;
  }
}

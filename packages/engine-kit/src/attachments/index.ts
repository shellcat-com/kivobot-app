import { constants } from "node:fs";
import { copyFile, lstat, mkdir, readFile, realpath } from "node:fs/promises";
import { join, sep } from "node:path";
import type { TurnAttachment } from "../types";
import { imageDimensions } from "./dimensions";

// What every adapter does with a message's attachments (T37). An engine that takes images
// gets them as pictures, within size limits. Every other attachment is copied into the bot's
// workspace, in an `attachments` folder, and the message names it: "Attached: notes.pdf at
// ./attachments/notes.pdf". The stored copy in KivoBot's data folder is never changed.
//
// The copy never follows a link: a symlinked `attachments` folder, or a link at the target
// name, is refused, and the folder's real path must be inside the workspace's real path.
// When the copy is refused or fails, the message names the stored copy instead.

/** The workspace folder that copies go into. */
export const WORKSPACE_FOLDER = "attachments";

export { imageDimensions } from "./dimensions";

/** Size limits for images sent as pictures. */
export interface ImageLimits {
  /** The largest single image, as sent (base64 or raw bytes, per `measure`). */
  perImage: number;
  /** All pictures of one message together, measured the same way. */
  total: number;
  /** How the size is counted: base64 text inside the request, or the file's raw bytes. */
  measure: "base64" | "raw";
  /** The longest side the model takes, in pixels. null: no check. */
  maxSidePx: number | null;
}

/**
 * Claude's API takes up to 5 MB of base64 an image and 8,000 px a side, and a request of at
 * most 32 MB. Pictures stay under 20 MB of base64 a message, so text and history fit. An ACP
 * agent passes images on to a model with similar caps, so it uses the same limits.
 */
export const INLINE_IMAGE_LIMITS: ImageLimits = {
  perImage: 5 * 1024 * 1024,
  total: 20 * 1024 * 1024,
  measure: "base64",
  maxSidePx: 8000,
};

/** The raw size that stays under 5 MB of base64: about 3.7 MB. */
export const INLINE_IMAGE_MAX_BYTES = Math.floor((INLINE_IMAGE_LIMITS.perImage / 4) * 3);

/** Codex reads `localImage` files itself. Up to 20 MB of them a message. */
export const LOCAL_IMAGE_LIMITS: ImageLimits = {
  perImage: 20 * 1024 * 1024,
  total: 20 * 1024 * 1024,
  measure: "raw",
  maxSidePx: null,
};

/** Why an image went as a file. */
export type FileReason = "too_large" | "over_total" | "too_wide";

const REASON_WORDS: Record<FileReason, string> = {
  too_large: "too large to send as a picture",
  over_total: "the message already holds as many pictures as it can carry",
  too_wide: "too wide or tall to send as a picture",
};

/** What the chat says when a picture went as a file because of its size. */
export const IMAGES_TOO_LARGE =
  "Some pictures were too large to send as pictures, so I sent their file paths.";

/** One attachment that went to the engine as a path, and the words that name it. */
export interface PlacedFile {
  attachment: TurnAttachment;
  /** `./attachments/notes.pdf`, or the stored copy's full path when copying failed. */
  where: string;
  /** Why an image went as a file, when it did. */
  reason?: FileReason;
}

/** An image to send as a picture, with its bytes as base64 when the limits count base64. */
export interface Picture {
  attachment: TurnAttachment;
  base64: string | null;
}

export interface ImagePlan {
  pictures: Picture[];
  /** Images that go as files, and why. */
  oversize: Array<{ attachment: TurnAttachment; reason: FileReason }>;
}

/**
 * Splits a message's images into pictures and files under `limits`, in order: an image too
 * large, too wide, or past the message's total goes as a file.
 */
export async function planImages(
  images: readonly TurnAttachment[],
  limits: ImageLimits,
): Promise<ImagePlan> {
  const plan: ImagePlan = { pictures: [], oversize: [] };
  let total = 0;
  for (const attachment of images) {
    const raw = await readFile(attachment.path);
    const base64 = limits.measure === "base64" ? raw.toString("base64") : null;
    const size = base64 === null ? raw.byteLength : base64.length;
    const dims = limits.maxSidePx === null ? null : imageDimensions(raw);
    let reason: FileReason | null = null;
    if (size > limits.perImage) reason = "too_large";
    else if (
      dims &&
      limits.maxSidePx !== null &&
      Math.max(dims.width, dims.height) > limits.maxSidePx
    )
      reason = "too_wide";
    else if (total + size > limits.total) reason = "over_total";
    if (reason) {
      plan.oversize.push({ attachment, reason });
      continue;
    }
    total += size;
    plan.pictures.push({ attachment, base64 });
  }
  return plan;
}

/**
 * Copies each attachment into `<cwd>/attachments/` under its own name. A different file
 * already there with that name keeps its place, and the copy is named `notes-2.pdf`. The
 * same bytes already there are used as they are. `reasons` adds why an image went as a file.
 */
export async function placeInWorkspace(
  cwd: string,
  attachments: readonly TurnAttachment[],
  reasons: ReadonlyMap<string, FileReason> = new Map(),
): Promise<PlacedFile[]> {
  const withReason = (attachment: TurnAttachment, where: string): PlacedFile => {
    const reason = reasons.get(attachment.id);
    return reason ? { attachment, where, reason } : { attachment, where };
  };
  if (attachments.length === 0) return [];
  const folder = await safeFolder(cwd);
  if (!folder) return attachments.map((a) => withReason(a, a.path));
  const placed: PlacedFile[] = [];
  const taken = new Set<string>();
  for (const attachment of attachments) {
    try {
      const name = await freeName(folder, safeName(attachment.name), attachment, taken);
      taken.add(name);
      const target = join(folder, name);
      if (!(await sameBytes(target, attachment.path))) {
        // EXCL: never write through a link or over a file that appeared meanwhile.
        await copyFile(attachment.path, target, constants.COPYFILE_EXCL);
      }
      placed.push(withReason(attachment, `./${WORKSPACE_FOLDER}/${name}`));
    } catch {
      placed.push(withReason(attachment, attachment.path));
    }
  }
  return placed;
}

/** "Attached: notes.pdf at ./attachments/notes.pdf", with the reason when an image went as a file. */
export function attachedLine(file: PlacedFile): string {
  const why = file.reason ? ` (${REASON_WORDS[file.reason]})` : "";
  return `Attached: ${file.attachment.name} at ${file.where}${why}`;
}

/** The user's text, then one "Attached:" line for each file. */
export function textWithFiles(text: string, files: readonly PlacedFile[]): string {
  const lines = files.map(attachedLine);
  if (lines.length === 0) return text;
  return text.trim().length > 0 ? `${text}\n\n${lines.join("\n")}` : lines.join("\n");
}

/** The stored copy as base64, for an image content block. */
export async function base64Of(attachment: TurnAttachment): Promise<string> {
  return (await readFile(attachment.path)).toString("base64");
}

/**
 * `<cwd>/attachments`, made when missing, or null when it is a link or not a folder, or when
 * its real path is not inside the workspace's real path.
 */
async function safeFolder(cwd: string): Promise<string | null> {
  const folder = join(cwd, WORKSPACE_FOLDER);
  try {
    const before = await lstat(folder).catch(() => null);
    if (before && (before.isSymbolicLink() || !before.isDirectory())) return null;
    if (!before) await mkdir(folder, { recursive: true });
    const after = await lstat(folder);
    if (after.isSymbolicLink() || !after.isDirectory()) return null;
    const [realCwd, realFolder] = await Promise.all([realpath(cwd), realpath(folder)]);
    return realFolder.startsWith(realCwd + sep) ? folder : null;
  } catch {
    return null;
  }
}

/** A name with no folder part and no leading dots. */
function safeName(name: string): string {
  const base = name.split(/[/\\]/).pop() ?? "";
  const plain = base.replace(/^[.\s]+/, "").trim();
  return plain.length > 0 ? plain : "file";
}

/** A name that is free, or holds a plain file with the same bytes. A link is never free. */
async function freeName(
  folder: string,
  name: string,
  attachment: TurnAttachment,
  taken: Set<string>,
): Promise<string> {
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  for (let n = 1; n < 1000; n++) {
    const candidate = n === 1 ? name : `${stem}-${n}${ext}`;
    if (taken.has(candidate)) continue;
    const target = join(folder, candidate);
    const info = await lstat(target).catch(() => null);
    if (!info) return candidate;
    if (info.isFile() && (await sameBytes(target, attachment.path))) return candidate;
  }
  return `${attachment.id}${ext}`;
}

/** True when `a` is a plain file (not a link) with the same bytes as `b`. */
async function sameBytes(a: string, b: string): Promise<boolean> {
  try {
    const [sa, sb] = await Promise.all([lstat(a), lstat(b)]);
    if (!sa.isFile() || sa.size !== sb.size) return false;
    const [ba, bb] = await Promise.all([readFile(a), readFile(b)]);
    return ba.equals(bb);
  } catch {
    return false;
  }
}

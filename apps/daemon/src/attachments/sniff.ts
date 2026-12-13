import { IMAGE_MIMES, type ImageMime } from "@kivobot/contracts";

// Tells an image from its first bytes. The type the browser claims is never trusted for an
// image: only a file that starts like a PNG, JPEG, GIF, or WebP is shown and sent as one.

/** The image type the bytes start with, or null when they are not one of the four. */
export function sniffImage(head: Uint8Array): ImageMime | null {
  const starts = (sig: number[], at = 0) =>
    head.length >= at + sig.length && sig.every((b, i) => head[at + i] === b);
  if (starts([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (starts([0xff, 0xd8, 0xff])) return "image/jpeg";
  if (starts([0x47, 0x49, 0x46, 0x38, 0x37, 0x61]) || starts([0x47, 0x49, 0x46, 0x38, 0x39, 0x61]))
    return "image/gif";
  // RIFF....WEBP
  if (starts([0x52, 0x49, 0x46, 0x46]) && starts([0x57, 0x45, 0x42, 0x50], 8)) return "image/webp";
  return null;
}

export function isImageMime(mime: string): mime is ImageMime {
  return (IMAGE_MIMES as readonly string[]).includes(mime);
}

const IMAGE_EXT: Record<ImageMime, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/gif": ".gif",
  "image/webp": ".webp",
};

/**
 * The extension of the stored copy. An image gets the one for its real type. A file keeps its
 * own extension when it is short and plain, so the engine sees `.pdf` or `.csv`.
 */
export function storedExtension(name: string, image: ImageMime | null): string {
  if (image) return IMAGE_EXT[image];
  const match = /\.([A-Za-z0-9]{1,10})$/.exec(name);
  return match?.[1] ? `.${match[1].toLowerCase()}` : "";
}

/** A browser's MIME type for a file, kept only when it looks like one. */
export function cleanMime(claimed: string | null | undefined): string {
  const value = (claimed ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
  return /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/.test(value) && value.length <= 200
    ? value
    : "application/octet-stream";
}

/**
 * True for a character that changes how text looks without being seen: C0 and C1 controls,
 * DEL, and the bidi marks and overrides that can make "exe.png" read as "png.exe".
 */
export function isHiddenControl(code: number): boolean {
  return (
    code < 0x20 ||
    (code >= 0x7f && code <= 0x9f) ||
    code === 0x061c ||
    code === 0x200e ||
    code === 0x200f ||
    (code >= 0x202a && code <= 0x202e) ||
    (code >= 0x2066 && code <= 0x2069)
  );
}

/**
 * A file name fit to show and to name a copy in a workspace: no folders, no control or bidi
 * characters, no leading dots, at most `max` characters. Empty becomes "file".
 */
export function cleanName(raw: string, max: number): string {
  const base = raw.normalize("NFC").split(/[/\\]/).pop() ?? "";
  const plain = [...base]
    .filter((ch) => !isHiddenControl(ch.charCodeAt(0)))
    .join("")
    .replace(/^[.\s]+/, "")
    .trim();
  if (plain.length === 0) return "file";
  if (plain.length <= max) return plain;
  const ext = /\.[A-Za-z0-9]{1,10}$/.exec(plain)?.[0] ?? "";
  return plain.slice(0, max - ext.length) + ext;
}

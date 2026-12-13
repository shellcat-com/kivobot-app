import { PAGE_LIMITS } from "@kivobot/contracts";

// The files an HTML page may take with it (M2, T50), by the end of their name. The store
// copies only these beside a version, and the pages origin serves only these.

export const OTHER_FILE_TYPES: Readonly<Record<string, string>> = {
  html: "text/html; charset=utf-8",
  htm: "text/html; charset=utf-8",
  css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8",
  mjs: "text/javascript; charset=utf-8",
  json: "application/json; charset=utf-8",
  txt: "text/plain; charset=utf-8",
  csv: "text/csv; charset=utf-8",
  md: "text/markdown; charset=utf-8",
  svg: "image/svg+xml",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  ico: "image/x-icon",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  mp4: "video/mp4",
  webm: "video/webm",
};

/** The content type of one of a page's other files, or null for a type that is not served. */
export function otherFileType(name: string): string | null {
  const dot = name.lastIndexOf(".");
  if (dot < 0) return null;
  return OTHER_FILE_TYPES[name.slice(dot + 1).toLowerCase()] ?? null;
}

/** The most bytes one of a page's other files may have: the page limits, by type. */
export function otherFileMax(type: string): number {
  const text = type.startsWith("text/") || type.startsWith("application/json");
  return text ? PAGE_LIMITS.textBytes : PAGE_LIMITS.binaryBytes;
}

/**
 * A file or folder name that may be part of a page's address: not empty, not hidden, and
 * with no slash, backslash, or control character.
 */
export function safePart(part: string): boolean {
  // biome-ignore lint/suspicious/noControlCharactersInRegex: control characters are refused.
  return part !== "" && !part.startsWith(".") && !/[\\/\u0000-\u001f\u007f]/.test(part);
}

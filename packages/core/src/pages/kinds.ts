import { PAGE_LIMITS, type PageKind } from "@kivobot/contracts";

// What kind of page a file makes, from its extension alone (M2, T50). Nothing else is a page
// this round: no SVG, no plain text.

const KIND_BY_EXTENSION: Readonly<Record<string, PageKind>> = {
  md: "markdown",
  markdown: "markdown",
  html: "html",
  htm: "html",
  pdf: "pdf",
  csv: "csv",
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
};

const IMAGE_MIME: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

/** A file name's extension in lower case, without the dot. "" when it has none. */
export function extensionOf(fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  if (dot <= 0 || dot === fileName.length - 1) return "";
  return fileName.slice(dot + 1).toLowerCase();
}

/** The page kind of a file, or null when it cannot be a page. */
export function pageKindOf(fileName: string): PageKind | null {
  return KIND_BY_EXTENSION[extensionOf(fileName)] ?? null;
}

/** Markdown, HTML, and CSV are text, kept to 5 MB. PDFs and images may be 20 MB. */
export function isTextKind(kind: PageKind): boolean {
  return kind === "markdown" || kind === "html" || kind === "csv";
}

/** The largest file of a kind, in bytes. */
export function maxBytesFor(kind: PageKind): number {
  return isTextKind(kind) ? PAGE_LIMITS.textBytes : PAGE_LIMITS.binaryBytes;
}

/** The content type a page file is served with. */
export function pageMime(kind: PageKind, fileName: string): string {
  switch (kind) {
    case "markdown":
      return "text/markdown; charset=utf-8";
    case "html":
      return "text/html; charset=utf-8";
    case "csv":
      return "text/csv; charset=utf-8";
    case "pdf":
      return "application/pdf";
    case "image":
      return IMAGE_MIME[extensionOf(fileName)] ?? "application/octet-stream";
  }
}

/** A size in megabytes as people say it: "31 MB", "5.2 MB", "0.4 MB". */
export function megabytes(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  if (mb >= 10) return `${Math.round(mb)} MB`;
  const one = Math.max(0.1, Math.round(mb * 10) / 10);
  return `${Number.isInteger(one) ? one.toFixed(0) : one.toFixed(1)} MB`;
}

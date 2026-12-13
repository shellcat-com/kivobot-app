import type { Item } from "@kivobot/contracts";
import type { PageRecord, PagesService } from "@kivobot/core/pages";
import type { ZipEntry } from "../rpc/zip";
import { readNoFollow } from "./store";

// Pages in a chat export (M2, T50, the T35 zip): the newest version of each page the chat
// shows goes in under `pages/<slug>.<ext>` while the export stays within its cap, and the
// Markdown gets a "Pages" section with each page's title, summary, and version count.

export interface ExportedPage {
  pageId: string;
  title: string;
  summary: string;
  versions: number;
  /** Its name inside the zip, or null when it was left out. */
  file: string | null;
  left: "too_big" | "missing" | null;
}

function slug(title: string): string {
  const out = title
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  return out || "page";
}

/**
 * The pages of `items`, in chat order, each once. A page goes in while the total stays within
 * `budget` bytes; one that does not fit is listed as left out.
 */
export function exportPages(
  service: PagesService | null,
  items: readonly Item[],
  budget: number,
): { pages: ExportedPage[]; entries: ZipEntry[]; markdown: string[] } {
  const pages: ExportedPage[] = [];
  const entries: ZipEntry[] = [];
  if (!service) return { pages, entries, markdown: [] };
  const seen = new Set<string>();
  const names = new Set<string>();
  let room = budget;
  for (const item of items) {
    if (item.kind !== "page" || seen.has(item.pageId)) continue;
    seen.add(item.pageId);
    const record: PageRecord | null = service.record(item.pageId);
    const newest = record?.versions.at(-1);
    const base = {
      pageId: item.pageId,
      title: record?.title ?? item.title,
      summary: record?.summary ?? item.summary,
      versions: record?.versions.length ?? 0,
    };
    if (!record || !newest) {
      pages.push({ ...base, file: null, left: "missing" });
      continue;
    }
    if (newest.bytes > room) {
      pages.push({ ...base, file: null, left: "too_big" });
      continue;
    }
    let data: Uint8Array;
    try {
      data = readNoFollow(service.versionPath(record, newest));
    } catch {
      pages.push({ ...base, file: null, left: "missing" });
      continue;
    }
    if (data.byteLength > room) {
      pages.push({ ...base, file: null, left: "too_big" });
      continue;
    }
    let name = `pages/${slug(record.title)}.${record.ext}`;
    for (let n = 2; names.has(name); n++) name = `pages/${slug(record.title)}-${n}.${record.ext}`;
    names.add(name);
    room -= data.byteLength;
    entries.push({ name, data });
    pages.push({ ...base, file: name, left: null });
  }
  return { pages, entries, markdown: pagesMarkdown(pages) };
}

/** The "Pages" section of the export's Markdown, or nothing when the chat has no pages. */
export function pagesMarkdown(pages: readonly ExportedPage[]): string[] {
  if (pages.length === 0) return [];
  const out = ["## Pages", ""];
  for (const page of pages) {
    const count = page.versions === 1 ? "1 version" : `${page.versions} versions`;
    const where = page.file
      ? ` [${page.file}](${encodeURI(page.file)})`
      : page.left === "too_big"
        ? " (not in this export: it would pass the size limit)"
        : " (not in this export: the file is gone)";
    out.push(`- **${page.title}** (${count}): ${page.summary}${where}`);
  }
  out.push("");
  return out;
}

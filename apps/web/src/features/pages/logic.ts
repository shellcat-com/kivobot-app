import type { PageKind } from "@kivobot/contracts";
import { FileText, FileType2, Globe, Image, type LucideIcon, Table } from "lucide-react";
import { t } from "../../copy/en";
import { dayLabel, timeLabel } from "../chat/logic/format";

// What the page card and the reader say and show, as plain functions (M2, T50).

export const KIND_ICON: Record<PageKind, LucideIcon> = {
  markdown: FileText,
  html: Globe,
  pdf: FileType2,
  csv: Table,
  image: Image,
};

/** Markdown and CSV are drawn by the app; HTML and PDF come from the pages origin. */
export function inFrame(kind: PageKind): boolean {
  return kind === "html" || kind === "pdf";
}

/** Markdown and CSV print from the app; the rest open in the browser to print. */
export function printsHere(kind: PageKind): boolean {
  return kind === "markdown" || kind === "csv";
}

/** "Today 10:42 AM", "Yesterday 9:00 PM", "Monday 8:15 AM". */
export function whenText(iso: string, now: Date = new Date()): string {
  return t("pages.reader.when", {
    day: dayLabel(iso, now, {
      today: t("pages.reader.today"),
      yesterday: t("pages.reader.yesterday"),
    }),
    time: timeLabel(iso),
  });
}

/**
 * The first `count` lines of a Markdown page as plain text, for the card: no heading marks,
 * list marks, emphasis, links, or code fences.
 */
export function previewLines(markdown: string, count = 4): string[] {
  const out: string[] = [];
  let fenced = false;
  for (const raw of markdown.split(/\r?\n/)) {
    if (/^ {0,3}(`{3,}|~{3,})/.test(raw)) {
      fenced = !fenced;
      continue;
    }
    let line = raw.trim();
    if (!line || /^([-*_]\s*){3,}$/.test(line) || /^\|?\s*:?-{3,}/.test(line)) continue;
    if (!fenced) {
      line = line
        .replace(/^#{1,6}\s+/, "")
        .replace(/\s+#+$/, "")
        .replace(/^>\s?/, "")
        .replace(/^([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, "")
        .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
        .replace(/`([^`]*)`/g, "$1")
        .replace(/(\*\*|__|~~)/g, "")
        .replace(/(^|\s)[*_]([^*_]+)[*_](?=\s|$|[.,;:!?])/g, "$1$2")
        .replace(/^\|\s*|\s*\|$/g, "")
        .replace(/\s*\|\s*/g, " · ")
        .trim();
    }
    if (!line) continue;
    out.push(line);
    if (out.length >= count) break;
  }
  return out;
}

/** What a second `load` of the frame means: the page went to another address. */
export function frameLoads(): { onLoad(): "first" | "navigated" } {
  let seen = 0;
  return {
    onLoad() {
      seen += 1;
      return seen === 1 ? "first" : "navigated";
    },
  };
}

/** A count as people read it: 1,000. */
export function count(n: number): string {
  return n.toLocaleString("en-US");
}

/** The CSV reader's line under the table, or null when it shows every row. */
export function rowsLine(shown: number, total: number): string | null {
  return total > shown
    ? t("pages.reader.rows", { shown: count(shown), total: count(total) })
    : null;
}

/** The same for columns, or null when it shows every column. */
export function columnsLine(shown: number, total: number): string | null {
  return total > shown
    ? t("pages.reader.columns", { shown: count(shown), total: count(total) })
    : null;
}

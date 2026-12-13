// Heading ids for the document layout (T49) and the page outline (T50). Both use these two
// functions, so an outline link always finds its heading.

const MAX_ID = 60;

/**
 * The id of a heading: lower case, letters and digits kept, every other run of characters
 * one `-`, trimmed of `-`, cut to 60 characters, and prefixed `h-`. A repeat gets `-2`, `-3`,
 * and so on. Empty text gives `h-section`. `seen` is shared by every heading of one document.
 */
export function headingId(text: string, seen: Map<string, number>): string {
  const slug = text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_ID);
  const base = `h-${slug || "section"}`;
  const count = (seen.get(base) ?? 0) + 1;
  seen.set(base, count);
  return count === 1 ? base : `${base}-${count}`;
}

export interface Heading {
  id: string;
  text: string;
  level: 1 | 2 | 3 | 4;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const ATX = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;

/** Inline Markdown marks taken off a heading's text, so the outline reads as the page does. */
function plainText(text: string): string {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/~~(.*?)~~/g, "$1")
    .trim();
}

/** The line under a setext heading: `===` for h1, `---` for h2. */
const SETEXT = /^ {0,3}(=+|-+)[ \t]*$/;
/** A line across the page, such as `***` or `- - -`. */
const RULE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:_[ \t]*){3,}|(?:-[ \t]*){3,})$/;
/** The start of a quote, a list item, or an HTML block. Text inside one is not at the top. */
const CONTAINER = /^ {0,3}(?:>|[-*+](?:[ \t]|$)|\d{1,9}[.)](?:[ \t]|$)|<[/!?]?[A-Za-z])/;
const INDENTED = /^(?: {4}|\t)/;

/**
 * The headings (h1 to h4) of a Markdown text, outside fenced code, in order: ATX headings
 * (`#` to `####`) and setext headings (a paragraph with `===` or `---` under it), as the
 * renderer reads them. Ids come from `headingId` over one shared map, the same ids the
 * document layout gives them.
 */
export function extractHeadings(markdown: string): Heading[] {
  const out: Heading[] = [];
  const seen = new Map<string, number>();
  const add = (raw: string, level: number) => {
    if (level > 4) return;
    const text = plainText(raw);
    out.push({ id: headingId(text, seen), text, level: level as Heading["level"] });
  };
  let fence: string | null = null;
  /** The lines of the paragraph being read at the top level, which `===` would make a heading. */
  let paragraph: string[] = [];
  /** Inside a quote, a list, or an HTML block, where a paragraph is not at the top level. */
  let container = false;
  let afterBlank = true;
  for (const line of markdown.split(/\r?\n/)) {
    const open = FENCE.exec(line);
    if (fence !== null) {
      if (open?.[1] && open[1][0] === fence[0] && open[1].length >= fence.length) fence = null;
      continue;
    }
    if (open?.[1]) {
      fence = open[1];
      paragraph = [];
      afterBlank = false;
      continue;
    }
    if (line.trim() === "") {
      paragraph = [];
      afterBlank = true;
      continue;
    }
    const blankBefore = afterBlank;
    afterBlank = false;
    const atx = ATX.exec(line);
    if (atx?.[1]) {
      add(atx[2] ?? "", atx[1].length);
      paragraph = [];
      container = false;
      continue;
    }
    if (container) {
      // A line right after the quote or list goes on with it. So does an indented one after a
      // blank line. A line at the left edge after a blank line is back at the top level.
      if (!blankBefore || /^[ \t]/.test(line)) continue;
      container = false;
    }
    if (paragraph.length === 0 && INDENTED.test(line)) continue;
    const under = SETEXT.exec(line);
    if (under?.[1] && paragraph.length > 0) {
      add(paragraph.map((l) => l.trim()).join(" "), under[1][0] === "=" ? 1 : 2);
      paragraph = [];
      continue;
    }
    if (RULE.test(line)) {
      paragraph = [];
      continue;
    }
    if (CONTAINER.test(line)) {
      container = true;
      paragraph = [];
      continue;
    }
    paragraph.push(line);
  }
  return out;
}

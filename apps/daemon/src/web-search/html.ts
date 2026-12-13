import { decodeEntities } from "@kivobot/core/pages";

// HTML to readable text for web_fetch (T52b). A small tag scanner, not a full parser: it
// keeps headings, paragraphs, list items, and table cells on their own lines, and drops
// scripts, styles, navigation, forms, and everything in <head> but the title. Nothing it
// returns is ever shown as HTML.

/** Elements whose content is never text for a reader. Their tags are skipped with the content. */
const DROPPED = new Set([
  "head",
  "nav",
  "footer",
  "aside",
  "form",
  "button",
  "select",
  "iframe",
  "svg",
  "canvas",
  "object",
  "picture",
  "video",
  "audio",
  "dialog",
  "menu",
]);

/** Elements whose content is raw text that may hold "<": jumped over to their closing tag. */
const RAW = new Set(["script", "style", "noscript", "template", "textarea", "title", "xmp"]);

/** Elements that sit apart, with a blank line before and after. */
const PARAGRAPH = new Set([
  "article",
  "blockquote",
  "details",
  "dl",
  "figure",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "header",
  "hr",
  "main",
  "ol",
  "p",
  "pre",
  "section",
  "table",
  "ul",
]);

/** Elements that start and end a line. */
const LINE = new Set(["address", "br", "dd", "div", "dt", "figcaption", "li", "summary", "tr"]);

const VOID = new Set([
  "area",
  "base",
  "br",
  "col",
  "embed",
  "hr",
  "img",
  "input",
  "link",
  "meta",
  "source",
  "track",
  "wbr",
]);

/** A role that marks navigation or page furniture. Elements with it are dropped like <nav>. */
const DROPPED_ROLE =
  /\brole\s*=\s*["']?(navigation|banner|contentinfo|search|menu|menubar|dialog)\b/i;
/** `hidden` and `aria-hidden="true"` content is not for readers either. */
const HIDDEN = /(?:^|\s)hidden(?:\s|=|$)|aria-hidden\s*=\s*["']?true/i;

const TAG =
  /<!--[\s\S]*?(?:-->|$)|<!\[CDATA\[[\s\S]*?(?:\]\]>|$)|<![^>]*>|<\?[^>]*>|<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;

export interface PageText {
  title: string | null;
  text: string;
}

/** The page's title from <title>, or its first <h1>, decoded and on one line. */
function titleOf(html: string): string | null {
  const match = /<title\b[^>]*>([\s\S]*?)<\/title\s*>/i.exec(html);
  const raw = match?.[1] ?? /<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/i.exec(html)?.[1] ?? "";
  const title = decodeEntities(raw.replace(/<[^>]*>/g, ""))
    .replace(/\s+/g, " ")
    .trim();
  return title.length > 0 ? title : null;
}

/** Readable text from an HTML document. */
export function htmlToText(html: string): PageText {
  const out: string[] = [];
  let pre = 0;
  /** While dropping an element: its name and how deep inside copies of it we are. */
  let dropping: { name: string; depth: number } | null = null;
  let at = 0;
  const lower = html.toLowerCase();

  /** Line ends written since the last text, so blocks in a row never stack blank lines. */
  let breaks = 2;
  const put = (words: string) => {
    out.push(words);
    breaks = 0;
  };
  const text = (raw: string) => {
    if (dropping || raw.length === 0) return;
    const decoded = decodeEntities(raw);
    if (pre > 0) put(decoded);
    else if (/\S/.test(decoded)) put(decoded.replace(/\s+/g, " "));
    else if (breaks === 0) out.push(" ");
  };
  const lineEnds = (wanted: number) => {
    for (; breaks < wanted; breaks++) out.push("\n");
  };

  TAG.lastIndex = 0;
  for (let match = TAG.exec(html); match; match = TAG.exec(html)) {
    text(html.slice(at, match.index));
    at = TAG.lastIndex;
    const [whole, closing, rawName, attrs = ""] = match;
    if (!rawName) continue; // A comment, a doctype, or CDATA.
    const name = rawName.toLowerCase();
    const selfClosing = whole.endsWith("/>") || VOID.has(name);

    if (!closing && RAW.has(name)) {
      // Jump to the closing tag, so a "<" inside a script is never read as a tag.
      const end = lower.indexOf(`</${name}`, at);
      at = end === -1 ? html.length : end;
      const close = html.indexOf(">", at);
      at = close === -1 ? html.length : close + 1;
      TAG.lastIndex = at;
      continue;
    }
    if (dropping) {
      if (name === dropping.name && !selfClosing) {
        dropping.depth += closing ? -1 : 1;
        if (dropping.depth === 0) dropping = null;
      }
      continue;
    }
    if (
      !closing &&
      !selfClosing &&
      (DROPPED.has(name) || DROPPED_ROLE.test(attrs) || HIDDEN.test(attrs))
    ) {
      dropping = { name, depth: 1 };
      continue;
    }
    if (name === "pre") pre = Math.max(0, pre + (closing ? -1 : 1));
    if (PARAGRAPH.has(name)) lineEnds(2);
    else if (LINE.has(name)) lineEnds(1);
    if (closing) continue;
    if (/^h[1-6]$/.test(name)) put(`${"#".repeat(Number(name[1]))} `);
    else if (name === "li") put("- ");
    else if (name === "td" || name === "th") put(" | ");
    else if (name === "img") {
      const alt = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(attrs);
      const words = (alt?.[1] ?? alt?.[2] ?? "").trim();
      if (words) put(` [Image: ${decodeEntities(words)}] `);
    }
  }
  text(html.slice(at));

  const body = out
    .join("")
    .split("\n")
    .map((l) =>
      l
        .replace(/^[ \t]*\|\s*/, "")
        .replace(/[ \t]+$/g, "")
        .replace(/^[ \t]+/, ""),
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title: titleOf(html), text: body };
}

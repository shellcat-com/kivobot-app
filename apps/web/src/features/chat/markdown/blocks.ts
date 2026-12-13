import { headingId } from "./headings";

// A rehype step that runs after the sanitizer (T49). It marks what the components draw
// differently: note boxes, number columns in tables, and heading ids in the document layout.
// It only reads text and sets data attributes the sanitizer has already let through or that
// it sets itself, so no raw HTML gets in.

/** The parts of a hast node this file reads and changes. */
export interface HastText {
  type: "text";
  value: string;
}
export interface HastElement {
  type: "element";
  tagName: string;
  properties?: Record<string, unknown>;
  children: HastNode[];
}
export type HastNode = HastElement | HastText | { type: "comment" | "raw"; value?: string };
interface HastRoot {
  type: "root";
  children: HastNode[];
}

export const CALLOUT_KINDS = ["note", "tip", "important", "warning"] as const;
export type CalloutKind = (typeof CALLOUT_KINDS)[number];

export function textOf(nodes: readonly HastNode[]): string {
  return nodes
    .map((n) => (n.type === "text" ? n.value : n.type === "element" ? textOf(n.children) : ""))
    .join("");
}

function isElement(node: HastNode | undefined, tag?: string): node is HastElement {
  return node?.type === "element" && (tag === undefined || node.tagName === tag);
}

function isBlank(node: HastNode): boolean {
  return node.type === "text" && node.value.trim() === "";
}

/** The note kind a bold label names: "Note", "Tip:", "Important", or "Warning". */
export function calloutFromLabel(label: string): CalloutKind | null {
  const word = label.trim().replace(/:$/, "").trim().toLowerCase();
  return (CALLOUT_KINDS as readonly string[]).includes(word) ? (word as CalloutKind) : null;
}

const MARKER = /^\s*\[!(NOTE|TIP|IMPORTANT|WARNING)\][ \t]*\r?\n?/i;

/** The note kind of a `[!NOTE]` style marker at the start of a text, with its length. */
export function calloutFromMarker(text: string): { kind: CalloutKind; length: number } | null {
  const match = MARKER.exec(text);
  if (!match?.[1]) return null;
  return { kind: match[1].toLowerCase() as CalloutKind, length: match[0].length };
}

/**
 * Whether a blockquote is a note box, and its kind. It is when its first paragraph starts
 * with a bold Note, Tip, Important, or Warning, or with `[!NOTE]` and the like. The label is
 * taken out of the text, since the box draws its own.
 */
export function markCallout(quote: HastElement): CalloutKind | null {
  const first = quote.children.find((c) => !isBlank(c));
  if (!isElement(first, "p")) return null;
  const lead = first.children[0];
  let kind: CalloutKind | null = null;
  if (isElement(lead, "strong")) {
    kind = calloutFromLabel(textOf(lead.children));
    if (kind) {
      first.children.shift();
      const next = first.children[0];
      if (next?.type === "text") next.value = next.value.replace(/^\s*:?\s*/, "");
    }
  } else if (lead?.type === "text") {
    const marker = calloutFromMarker(lead.value);
    if (marker) {
      kind = marker.kind;
      lead.value = lead.value.slice(marker.length);
    }
  }
  if (!kind) return null;
  // A line break left at the start, as after `[!NOTE]` on a line of its own.
  while (first.children[0] && (isBlank(first.children[0]) || isElement(first.children[0], "br")))
    first.children.shift();
  if (first.children.length === 0) quote.children.splice(quote.children.indexOf(first), 1);
  quote.properties = { ...quote.properties, dataCallout: kind };
  return kind;
}

const NUMBER = /^[+\-−]?[$€£¥]?\d[\d,.\s]*(?:%|[kKmMbB])?$/;

/** A table cell that holds only a number, such as 42, -3.5, 1,200, $4.50, or 12%. */
export function isNumberCell(text: string): boolean {
  return NUMBER.test(text.trim());
}

function rowsOf(section: HastElement | undefined): HastElement[] {
  return section ? section.children.filter((c): c is HastElement => isElement(c, "tr")) : [];
}

function cellsOf(row: HastElement): HastElement[] {
  return row.children.filter((c): c is HastElement => isElement(c, "td") || isElement(c, "th"));
}

/**
 * The columns of a table whose body cells are all numbers. A table with no body rows has
 * none.
 */
export function numericColumns(body: readonly (readonly string[])[]): Set<number> {
  const out = new Set<number>();
  if (body.length === 0) return out;
  const width = Math.max(...body.map((r) => r.length));
  for (let col = 0; col < width; col++) {
    if (body.every((row) => isNumberCell(row[col] ?? ""))) out.add(col);
  }
  return out;
}

function markTable(table: HastElement): void {
  const head = table.children.find((c): c is HastElement => isElement(c, "thead"));
  const body = table.children.find((c): c is HastElement => isElement(c, "tbody"));
  const bodyRows = rowsOf(body);
  const numeric = numericColumns(bodyRows.map((r) => cellsOf(r).map((c) => textOf(c.children))));
  if (numeric.size === 0) return;
  for (const row of [...rowsOf(head), ...bodyRows]) {
    cellsOf(row).forEach((cell, i) => {
      if (numeric.has(i)) cell.properties = { ...cell.properties, dataNumeric: "true" };
    });
  }
}

const HEADINGS = new Set(["h1", "h2", "h3", "h4"]);

function walk(nodes: HastNode[], visit: (node: HastElement) => void): void {
  for (const node of nodes) {
    if (node.type !== "element") continue;
    visit(node);
    walk(node.children, visit);
  }
}

/**
 * The rehype plugin. `ids` gives the top-level h1 to h4 their ids, in order over one map, as
 * `extractHeadings` does. `idPrefix` goes before each id with a `-`. A chat gives each
 * message its own, so two replies with the same heading never share an id on the page.
 */
export function replyBlocks(options: { ids?: boolean; idPrefix?: string } = {}) {
  const prefix = options.idPrefix ? `${options.idPrefix}-` : "";
  return (tree: HastRoot) => {
    if (options.ids) {
      const seen = new Map<string, number>();
      for (const node of tree.children) {
        if (isElement(node) && HEADINGS.has(node.tagName)) {
          const id = headingId(textOf(node.children), seen);
          node.properties = { ...node.properties, id: `${prefix}${id}` };
        }
      }
    }
    walk(tree.children, (node) => {
      if (node.tagName === "blockquote") markCallout(node);
      else if (node.tagName === "table") markTable(node);
    });
  };
}

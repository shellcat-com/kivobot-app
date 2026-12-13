// Turning what the user typed into an FTS5 match expression (T38). The rules:
//
// - "two words" in double quotes is a phrase: those words, in that order.
// - -word, or -"two words", leaves out items that have it.
// - Every other word matches the start of a word: `deploy` finds "deployment".
//
// Everything is quoted before it reaches FTS5, so AND, OR, NOT, NEAR, `*`, `:` and brackets
// the user types are plain text, never operators.

export interface ParsedQuery {
  /** Words and phrases that must all be there. */
  include: Term[];
  /** Words and phrases that must not be there. */
  exclude: Term[];
  /** Words and phrases past MAX_TERMS, left out of the search. */
  ignored: number;
}

/**
 * A search uses at most this many words and phrases, the first ones typed. Each one is a
 * list FTS5 reads and intersects; a cap keeps a pasted paragraph from holding up the daemon.
 */
export const MAX_TERMS = 12;

export interface Term {
  text: string;
  phrase: boolean;
}

/** True when a piece of text holds a letter or a digit, so the tokenizer keeps something. */
function hasWord(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text);
}

/** Splits the user's text into words, phrases, and left-out terms. */
export function parseQuery(input: string): ParsedQuery {
  const include: Term[] = [];
  const exclude: Term[] = [];
  let ignored = 0;
  let i = 0;
  // Control characters (NUL among them) make FTS5 refuse the query; they are never words.
  const text = input.normalize("NFC").replace(/\p{Cc}/gu, " ");
  while (i < text.length) {
    const ch = text[i] as string;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    let negate = false;
    if (ch === "-" && i + 1 < text.length && !/\s/.test(text[i + 1] as string)) {
      negate = true;
      i++;
    }
    let term: Term;
    if (text[i] === '"') {
      // A phrase runs to the next quote, or to the end when the quote is not closed yet.
      const end = text.indexOf('"', i + 1);
      const body = end === -1 ? text.slice(i + 1) : text.slice(i + 1, end);
      i = end === -1 ? text.length : end + 1;
      term = { text: body.trim(), phrase: true };
    } else {
      let end = i;
      while (end < text.length && !/\s/.test(text[end] as string)) end++;
      term = { text: text.slice(i, end), phrase: false };
      i = end;
    }
    if (!hasWord(term.text)) continue;
    if (include.length + exclude.length >= MAX_TERMS) {
      ignored++;
      continue;
    }
    (negate ? exclude : include).push(term);
  }
  return { include, exclude, ignored };
}

function quote(term: Term): string {
  const body = `"${term.text.replaceAll('"', '""')}"`;
  return term.phrase ? body : `${body}*`;
}

/**
 * The FTS5 expression for the user's text, or null when there is nothing to look for (only
 * left-out words, or no words at all). `column` limits the match to one column.
 */
export function matchExpression(input: string, column?: "files"): string | null {
  const { include, exclude } = parseQuery(input);
  if (include.length === 0) return null;
  let expr = `(${include.map(quote).join(" ")})`;
  for (const term of exclude) expr += ` NOT ${quote(term)}`;
  return column ? `${column} : (${expr})` : expr;
}

// ---- excerpts ----

/** Marks FTS5's snippet() puts around each match. Control characters no message holds. */
export const MARK_OPEN = "\u0001";
export const MARK_CLOSE = "\u0002";
/** The longest excerpt sent to the page, in characters. */
export const EXCERPT_MAX = 300;

/**
 * Turns a snippet with marks into plain text and the marked ranges. Runs of white space,
 * new lines included, become one space, so an excerpt is always one line.
 */
export function readSnippet(snippet: string): { excerpt: string; marks: Array<[number, number]> } {
  let out = "";
  const marks: Array<[number, number]> = [];
  let open: number | null = null;
  let space = false;
  for (const ch of snippet) {
    if (ch === MARK_OPEN) {
      if (space && out.length > 0) out += " ";
      space = false;
      open = out.length;
      continue;
    }
    if (ch === MARK_CLOSE) {
      if (open !== null && out.length > open) marks.push([open, out.length]);
      open = null;
      continue;
    }
    if (/\s/.test(ch)) {
      space = true;
      continue;
    }
    if (space && out.length > 0) out += " ";
    space = false;
    out += ch;
  }
  if (out.length <= EXCERPT_MAX) return { excerpt: out, marks };
  // A very long word, such as a pasted key, can make one token longer than the room. The cut
  // never falls between the two halves of a character outside the basic plane (an emoji).
  let at = EXCERPT_MAX - 1;
  const last = out.charCodeAt(at - 1);
  if (last >= 0xd800 && last <= 0xdbff) at -= 1;
  const cut = `${out.slice(0, at)}…`;
  const kept = marks
    .filter(([start]) => start < at)
    .map(([start, end]): [number, number] => [start, Math.min(end, at)]);
  return { excerpt: cut, marks: kept };
}

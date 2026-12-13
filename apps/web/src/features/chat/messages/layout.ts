// Which layout a bot reply takes (T49). Short replies stay chat bubbles; long or structured
// ones are set as a document.

export type ReplyLayout = "bubble" | "document";

/** More than this many non-empty lines, or lines in one code block, makes a document. */
export const LAYOUT_MAX_LINES = 12;
/** Longer than this many characters makes a document. */
export const LAYOUT_MAX_CHARS = 1_200;

const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const HEADING = /^ {0,3}#{1,6}(?:[ \t]|$)/;
/** A table's delimiter row, such as `|---|:--:|` or `--- | ---`. */
const TABLE_RULE = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

/**
 * "document" when the text has a Markdown heading, a table, or a fenced code block of more
 * than 12 lines; has more than 12 non-empty lines; or is longer than 1,200 characters.
 * Otherwise "bubble". A code block still open counts the lines it has so far.
 */
export function replyLayout(text: string): ReplyLayout {
  if (text.length > LAYOUT_MAX_CHARS) return "document";
  const lines = text.split(/\r?\n/);
  if (lines.filter((l) => l.trim() !== "").length > LAYOUT_MAX_LINES) return "document";
  let fence: string | null = null;
  let codeLines = 0;
  let previous = "";
  for (const line of lines) {
    const open = FENCE.exec(line);
    if (fence !== null) {
      if (open?.[1] && open[1][0] === fence[0] && open[1].length >= fence.length) {
        fence = null;
        continue;
      }
      codeLines++;
      if (codeLines > LAYOUT_MAX_LINES) return "document";
      continue;
    }
    if (open?.[1]) {
      fence = open[1];
      codeLines = 0;
      continue;
    }
    if (HEADING.test(line)) return "document";
    if (previous.includes("|") && TABLE_RULE.test(line)) return "document";
    previous = line;
  }
  return "bubble";
}

/**
 * The layout of a reply as it streams: it starts as a bubble and switches once, the first
 * time the rule says document. It never switches back.
 */
export function nextLayout(previous: ReplyLayout | null, text: string): ReplyLayout {
  return previous === "document" ? "document" : replyLayout(text);
}

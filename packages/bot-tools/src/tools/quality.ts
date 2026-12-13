import type { z } from "zod";

// The rules every KivoBot tool keeps (M2, T52b): a result fits in 8,000 characters, and an
// error says what went wrong and what to do next in plain words, with no stack trace or raw
// JSON. The tools keep these themselves; the server applies them once more to every call.

/** The most characters a tool result holds. */
export const RESULT_MAX_CHARS = 8_000;

/** The most characters an error message holds. */
const ERROR_MAX_CHARS = 600;

const HELPER_END = "</helper-result>";
const APP_BEGIN = /^----- begin (.+) result ([0-9a-f]{32}) \(.*\) -----$/gm;

/**
 * The line that closes the labelled block `kept` ends inside, or null. A helper's result sits
 * in `<helper-result …>` and an app's between two marker lines (see `resultBlock` and
 * `labelResult` in @kivobot/core); a cut must not leave either open.
 */
function openBlockEnd(kept: string): string | null {
  const helper = kept.lastIndexOf("<helper-result ");
  if (helper !== -1 && !kept.includes(HELPER_END, helper)) return HELPER_END;
  const app = [...kept.matchAll(APP_BEGIN)].at(-1);
  if (app) {
    const end = `----- end ${app[1]} result ${app[2]} -----`;
    if (!kept.includes(end, app.index)) return end;
  }
  return null;
}

/**
 * A result over the cap, cut with a line that says how to get the rest. A cut inside a
 * labelled block keeps the block's closing line, and the note comes after it.
 */
export function capResult(text: string, max = RESULT_MAX_CHARS): string {
  if (text.length <= max) return text;
  const note = (left: number) =>
    `\n[${left.toLocaleString("en-US")} more characters left out. Ask for less at a time, such as a smaller limit, a search, or the next offset or cursor.]`;
  let keep = Math.max(0, max - note(text.length).length);
  const end = openBlockEnd(text.slice(0, keep));
  if (!end) return `${text.slice(0, keep)}${note(text.length - keep)}`;
  keep = Math.max(0, keep - end.length - 1);
  return `${text.slice(0, keep)}\n${end}${note(text.length - keep)}`;
}

const HELPER_BLOCK =
  /(<helper-result helper="([^"]*)"[^>]*>\n[^\n]*\n\n)([\s\S]*?)\n<\/helper-result>/g;
/** Room for the line under a cut helper result. */
const HELPER_NOTE_ROOM = 200;
/** A helper result is never cut to less than this, however many there are. */
const HELPER_BODY_MIN = 200;

/**
 * Helper results that fit a tool result. Each result keeps its opening label and its closing
 * line; only the text between them is cut, from `offset`, with a line under the block that
 * says how to read on with helper_status. Text with no helper result comes back unchanged.
 */
export function fitHelperResults(text: string, offset = 0, max = RESULT_MAX_CHARS): string {
  const blocks = [...text.matchAll(HELPER_BLOCK)];
  if (blocks.length === 0) return text;
  if (offset === 0 && text.length <= max) return text;
  const bodies = blocks.reduce((sum, block) => sum + (block[3]?.length ?? 0), 0);
  const outside = text.length - bodies;
  const share = Math.max(
    HELPER_BODY_MIN,
    Math.floor((max - outside - blocks.length * HELPER_NOTE_ROOM) / blocks.length),
  );
  const n = (value: number) => value.toLocaleString("en-US");
  return text.replace(HELPER_BLOCK, (_all, head: string, id: string, body: string) => {
    const from = Math.min(offset, body.length);
    const part = body.slice(from, from + share);
    const end = from + part.length;
    const left = body.length - end;
    const block = `${head}${part}\n${HELPER_END}`;
    if (from === 0 && left === 0) return block;
    const more =
      left > 0
        ? ` ${n(left)} more; call helper_status with helperIds ["${id}"] and offset ${end}.`
        : "";
    return `${block}\n[Characters ${n(from)} to ${n(end)} of ${n(body.length)} of this result.${more}]`;
  });
}

/** Looks like a stack trace line, or a message that is mostly JSON. */
function looksTechnical(line: string): boolean {
  const t = line.trim();
  return (
    /^at\s.+[(:]\d|^at\s/.test(t) || /^[[{].*[\]}]$/.test(t) || /node_modules|\.ts:\d+/.test(t)
  );
}

/**
 * An error message the bot can act on: the first plain lines of the message, without stack
 * lines or raw JSON, cut to a few sentences. A message with nothing plain left gets a generic
 * line that names the tool and the next step.
 */
export function plainError(message: string, toolName: string): string {
  const lines = message
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0 && !looksTechnical(l));
  let text = lines.join(" ").replace(/\s+/g, " ").trim();
  if (text.length > ERROR_MAX_CHARS) text = `${text.slice(0, ERROR_MAX_CHARS - 1).trimEnd()}…`;
  if (text === "") {
    return `${toolName} did not work this time. Try once more; if it fails again, tell the user what you were trying to do.`;
  }
  return text;
}

/** Input that does not fit the schema, in plain words: which field and what is wrong. */
export function inputError(error: z.ZodError, toolName: string): string {
  const issues = error.issues.slice(0, 5).map((issue) => {
    const where = issue.path.length > 0 ? issue.path.join(".") : "the input";
    return `${where}: ${issue.message}`;
  });
  const more = error.issues.length > 5 ? ` (and ${error.issues.length - 5} more)` : "";
  return plainError(
    `The input for ${toolName} is not valid. ${issues.join("; ")}${more}. Fix it and call ${toolName} again.`,
    toolName,
  );
}

/** How many entries a list tool returns when the bot gives no limit. */
export const LIST_DEFAULT = 20;

/** The most entries a list tool returns in one call. */
export const LIST_MAX = 50;

/** A list as one JSON object per line: easy to read and smaller than indented JSON. */
export function linesOf(entries: readonly unknown[]): string {
  return entries.map((entry) => JSON.stringify(entry)).join("\n");
}

/** One page of a list, and the line that says how to get the next one. */
export function pageOf<T>(
  all: readonly T[],
  args: { offset?: number | undefined; limit?: number | undefined },
  noun: string,
): { page: T[]; note: string } {
  const offset = Math.max(0, args.offset ?? 0);
  const limit = Math.min(LIST_MAX, Math.max(1, args.limit ?? LIST_DEFAULT));
  const page = all.slice(offset, offset + limit);
  const end = offset + page.length;
  if (page.length === 0) {
    return {
      page,
      note: `No ${noun} at offset ${offset}; there are ${all.length} in all. Call again with a lower offset.`,
    };
  }
  const note =
    end < all.length
      ? `Showing ${noun} ${offset + 1} to ${end} of ${all.length}. For more, call again with offset ${end}.`
      : `Showing ${noun} ${offset + 1} to ${end} of ${all.length}.`;
  return { page, note };
}

/** A long text from `offset`, cut to `max` characters with a line that says how to go on. */
export function windowOf(
  text: string,
  offset: number | undefined,
  max: number,
): { part: string; note: string | null } {
  const from = Math.min(Math.max(0, offset ?? 0), text.length);
  const part = text.slice(from, from + max);
  const left = text.length - (from + part.length);
  return {
    part,
    note:
      left > 0
        ? `${left.toLocaleString("en-US")} more characters; call again with offset ${from + part.length}.`
        : null,
  };
}

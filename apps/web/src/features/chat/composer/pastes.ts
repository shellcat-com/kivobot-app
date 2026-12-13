import { LIMITS } from "@kivobot/contracts";

// Long pastes become chips in the message box (T47). A chip keeps its text whole; on send the
// message is the typed text, then each chip's text in the order pasted, one blank line apart.

/** A paste longer than this many characters becomes a chip. */
export const PASTE_CHIP_OVER = 2000;
/** At most this many chips per draft. A sixth long paste goes into the text as usual. */
export const MAX_PASTES = 5;
/** The name of the file "Attach as a file" uploads. */
export const PASTE_FILE_NAME = "pasted-text.txt";

export interface PasteChip {
  id: string;
  text: string;
}

/** True when this paste should become a chip, given how many chips the draft has. */
export function makesChip(pasted: string, chips: number): boolean {
  return pasted.length > PASTE_CHIP_OVER && chips < MAX_PASTES;
}

/** The message to send: the typed text, then each chip's text in order, a blank line apart. */
export function composeMessage(typed: string, pastes: readonly { text: string }[]): string {
  return [typed.trim(), ...pastes.map((p) => p.text)].filter((s) => s.length > 0).join("\n\n");
}

/**
 * How long `composeMessage` would be, without building it. The box asks on every keystroke,
 * and joining five long chips each time is slow.
 */
export function messageLength(typed: string, pastes: readonly { text: string }[]): number {
  let parts = 0;
  let total = 0;
  for (const length of [typed.trim().length, ...pastes.map((p) => p.text.length)]) {
    if (length === 0) continue;
    parts += 1;
    total += length;
  }
  return total + Math.max(0, parts - 1) * 2;
}

/** True when a message, or a message of this length, is too long to send (LIMITS.messageText). */
export function overLimit(message: string | number): boolean {
  return (typeof message === "number" ? message : message.length) > LIMITS.messageText;
}

/** A count with thousands separators, such as 2,431. */
export function countLabel(n: number): string {
  return new Intl.NumberFormat("en-US").format(n);
}

/** Puts `insert` in place of the text between `start` and `end`. Returns the caret after it. */
export function insertAt(
  text: string,
  insert: string,
  start: number,
  end = start,
): { text: string; caret: number } {
  const from = Math.max(0, Math.min(start, text.length));
  const to = Math.max(from, Math.min(end, text.length));
  return { text: text.slice(0, from) + insert + text.slice(to), caret: from + insert.length };
}

let next = 1;
/** A new chip's id, unique in this page. */
export function pasteId(): string {
  return `paste-${next++}`;
}

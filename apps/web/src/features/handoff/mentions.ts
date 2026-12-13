import type { Bot } from "@kivobot/contracts";
import { create } from "zustand";

// Mentions in the message box (master plan 4.18). Typing `@` opens a list of bots; a choice
// writes "@Name" into the text and shows a chip for it. A pasted bot link becomes the same
// "@Name" and chip. The chips are the mentions sent with `chat.send`: removing a chip removes
// its "@Name" from the text, and deleting the "@Name" from the text removes the chip.

/** The `@` being typed at the caret: where it starts and what follows it. */
export interface MentionQuery {
  start: number;
  query: string;
}

const QUERY = /^[^\s@]{0,40}$/;

export function mentionQuery(text: string, caret: number): MentionQuery | null {
  const before = text.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at === -1) return null;
  if (at > 0 && !/\s/.test(before[at - 1] ?? "")) return null;
  const query = before.slice(at + 1);
  return QUERY.test(query) ? { start: at, query } : null;
}

/** The bots the list offers for a query: not the bot being written to, names first. */
export function mentionCandidates(bots: Bot[], query: string, selfId: string): Bot[] {
  const q = query.toLowerCase();
  const rank = (b: Bot) => {
    const name = b.name.toLowerCase();
    if (name.startsWith(q)) return 0;
    if (name.includes(q)) return 1;
    if ((b.job ?? "").toLowerCase().includes(q)) return 2;
    return 3;
  };
  return bots
    .filter((b) => b.id !== selfId && rank(b) < 3)
    .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
}

/** Writes "@Name " in place of the `@query` being typed. Returns the text and the caret. */
export function insertMention(
  text: string,
  query: MentionQuery,
  caret: number,
  name: string,
): { text: string; caret: number } {
  const token = `@${name} `;
  const after = text.slice(caret).replace(/^ /, "");
  return {
    text: `${text.slice(0, query.start)}${token}${after}`,
    caret: query.start + token.length,
  };
}

/** Writes "@Name " at the caret, for a pasted bot link. */
export function insertAt(text: string, caret: number, insert: string) {
  const before = text.slice(0, caret);
  const pad = before.length > 0 && !/\s$/.test(before) ? " " : "";
  const value = `${before}${pad}${insert}${text.slice(caret)}`;
  return { text: value, caret: before.length + pad.length + insert.length };
}

const WORD_CHAR = /[\p{L}\p{N}_]/u;

/**
 * Where the first whole "@Name" starts, or -1. The name must end there: the next character is
 * not a letter, a digit, or "_". So "@Researcher" is not a mention of a bot named "Research".
 */
export function tokenIndex(text: string, name: string): number {
  const token = `@${name}`;
  let at = text.indexOf(token);
  while (at !== -1) {
    // Read the next character whole, so half of an emoji or a rare letter is not misread.
    const next = text.codePointAt(at + token.length);
    if (next === undefined || !WORD_CHAR.test(String.fromCodePoint(next))) return at;
    at = text.indexOf(token, at + 1);
  }
  return -1;
}

export function hasToken(text: string, name: string): boolean {
  return tokenIndex(text, name) !== -1;
}

/** Takes the first "@Name" (and one space after it) out of the text. */
export function removeToken(text: string, name: string): string {
  const token = `@${name}`;
  const at = tokenIndex(text, name);
  if (at === -1) return text;
  const end = text[at + token.length] === " " ? at + token.length + 1 : at + token.length;
  return text.slice(0, at) + text.slice(end);
}

/** The mentions that still have their "@Name" in the text. */
export function keepMentioned(ids: string[], text: string, nameOf: (id: string) => string | null) {
  return ids.filter((id) => {
    const name = nameOf(id);
    return name !== null && hasToken(text, name);
  });
}

/**
 * The chips to keep once a message is accepted. The ids that went with it leave, unless the
 * text now in the box mentions the same bot again. Chips added while the send was on its way
 * stay: they belong to the next message.
 */
export function afterSend(
  ids: string[],
  sent: string[],
  text: string,
  nameOf: (id: string) => string | null,
): string[] {
  return ids.filter((id) => {
    if (!sent.includes(id)) return true;
    const name = nameOf(id);
    return name !== null && hasToken(text, name);
  });
}

interface MentionStore {
  byBot: Record<string, string[]>;
  set(botId: string, ids: string[]): void;
}

const NONE: string[] = [];

export const useMentionStore = create<MentionStore>()((set) => ({
  byBot: {},
  set: (botId, ids) => set((s) => ({ byBot: { ...s.byBot, [botId]: ids } })),
}));

export function useMentionIds(botId: string): string[] {
  return useMentionStore((s) => s.byBot[botId] ?? NONE);
}

export function mentionIds(botId: string): string[] {
  return useMentionStore.getState().byBot[botId] ?? NONE;
}

export function clearMentions(botId: string): void {
  useMentionStore.getState().set(botId, []);
}

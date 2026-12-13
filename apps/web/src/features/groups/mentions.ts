// Who a group message names with `@Name` (M2, T41). The daemon has the same rules in
// packages/core/src/groups/mentions.ts; this copy lets the message box say who a message goes
// to before it is sent. Change both together.
//
// - A name counts as `@Name` where neither the character before the `@` nor the one after
//   the name is a letter, digit, or "_": "@Researcher" does not name "Research", and
//   "a@kivo.dev" names nobody.
// - Where two names start at the same `@`, the longer wins: "@Sam Lee" names "Sam Lee".
// - An `@` inside `code` or a ``` block names nobody.

const WORD_CHAR = /[\p{L}\p{N}_]/u;

/** The text with code spans and code blocks blanked out, the same length. */
export function withoutCode(text: string): string {
  const blank = (match: string) => match.replace(/[^\n]/g, " ");
  return text.replace(/```[\s\S]*?(```|$)/g, blank).replace(/`[^`\n]*`/g, blank);
}

/** The bots the text names, in the order first named. */
export function namedBots<T extends { id: string; name: string }>(
  text: string,
  bots: readonly T[],
): Array<{ bot: T; at: number }> {
  const lower = withoutCode(text).toLowerCase();
  // At each `@`, the longest name that matches there.
  const best = new Map<number, { bot: T; length: number }>();
  for (const bot of bots) {
    const name = bot.name.toLowerCase();
    const token = `@${name}`;
    for (let at = lower.indexOf(token); at !== -1; at = lower.indexOf(token, at + 1)) {
      const before = at === 0 ? undefined : lower[at - 1];
      const next = lower.codePointAt(at + token.length);
      if (before !== undefined && WORD_CHAR.test(before)) continue;
      if (next !== undefined && WORD_CHAR.test(String.fromCodePoint(next))) continue;
      const held = best.get(at);
      if (!held || held.length < name.length) best.set(at, { bot, length: name.length });
    }
  }
  const out: Array<{ bot: T; at: number }> = [];
  for (const [at, { bot }] of [...best.entries()].sort((a, b) => a[0] - b[0])) {
    if (!out.some((o) => o.bot.id === bot.id)) out.push({ bot, at });
  }
  return out;
}

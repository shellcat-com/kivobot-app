import type { Bot, HandoffInclude, Item } from "@kivobot/contracts";

// The hand-off dialog's preview (master plan 4.18): what the target bot gets besides the note.
// It follows the daemon's rules (packages/core/src/handoff/transcript.ts): only the main chat,
// no reasoning, plans, or cards, and at most 6,000 characters.

export const HANDOFF_PART_CHARS = 6_000;
/** How much of the part the dialog shows. */
export const PREVIEW_CHARS = 420;

type Kept = Extract<Item, { kind: "user_message" | "bot_message" | "tool_call" | "note" }>;

function kept(item: Item): item is Kept {
  if (item.fromHelper) return false;
  if (item.kind === "user_message") return item.text.trim().length > 0;
  if (item.kind === "bot_message") return !item.streaming && item.text.trim().length > 0;
  return item.kind === "tool_call" || item.kind === "note";
}

function line(item: Kept, bot: Pick<Bot, "name">): string {
  switch (item.kind) {
    case "user_message":
      return `User: ${item.text.trim()}`;
    case "bot_message":
      return `${bot.name}: ${item.text.trim()}`;
    case "tool_call":
      return `${bot.name} used a tool: ${item.title} (${item.status})`;
    case "note":
      return `Note: ${item.text.trim()}`;
  }
}

/** The part of the chat a hand-off carries, before it is cut to 6,000 characters. */
export function handoffPart(items: Item[], bot: Pick<Bot, "name">, include: HandoffInclude) {
  const list = items.filter(kept);
  if (include === "last_answer") {
    const answer = [...list].reverse().find((i) => i.kind === "bot_message");
    return answer?.kind === "bot_message" ? answer.text.trim() : "";
  }
  const start =
    include === "all"
      ? 0
      : Math.max(
          0,
          list.findLastIndex((i) => i.kind === "user_message"),
        );
  return list
    .slice(start)
    .filter((i) => i.kind !== "note")
    .map((i) => line(i, bot))
    .join("\n\n");
}

export interface Preview {
  /** The start of the part, for the dialog. */
  shown: string;
  /** Characters of the part the dialog does not show. */
  more: number;
  /** The daemon cuts the part to 6,000 characters. */
  cut: boolean;
  empty: boolean;
}

export function previewOf(part: string, max = PREVIEW_CHARS): Preview {
  const sent = part.slice(0, HANDOFF_PART_CHARS);
  const shown = sent.length > max ? `${sent.slice(0, max).trimEnd()}…` : sent;
  return {
    shown,
    more: Math.max(0, sent.length - max),
    cut: part.length > HANDOFF_PART_CHARS,
    empty: part.trim().length === 0,
  };
}

/** The bots a hand-off can go to: everyone but the source, most recent first, by search. */
export function handOffTargets(bots: Bot[], fromBotId: string, query: string): Bot[] {
  const q = query.trim().toLowerCase();
  const at = (b: Bot) => b.lastActivityAt ?? b.createdAt;
  return bots
    .filter((b) => b.id !== fromBotId)
    .filter(
      (b) =>
        q.length === 0 ||
        b.name.toLowerCase().includes(q) ||
        (b.job ?? "").toLowerCase().includes(q),
    )
    .sort((a, b) => at(b).localeCompare(at(a)) || a.name.localeCompare(b.name));
}

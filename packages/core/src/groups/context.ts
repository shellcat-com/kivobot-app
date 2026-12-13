import { GROUP_LIMITS, type Item } from "@kivobot/contracts";
import type { CoreStore, GroupRecord, RunRecord } from "../ports";

// What a member reads before its turn in a group chat (M2, T41): who is in the group, and
// the group messages since its last turn, at most 8,000 characters, the oldest left out
// first, with a line that says so. Each member keeps its own engine session, so this is how
// it hears what the others said.
//
// "Since its last turn" means after the newest group item the member was given before then:
// a message posted while that turn worked (another member's answer to the same message) was
// not in its context, so it is now. The service keeps that mark per member and group, on
// disk. The member's own messages are left out.
//
// Each message starts a line with `[user]` or `[bot: Name]`. Its other lines are indented, so
// no message can start a line that looks like another speaker's.

/** How many history pages the context reads back at most, 200 items each. */
const MAX_PAGES = 5;
const PAGE = 200;
/** Continuation lines of a message start with this. */
const INDENT = "    ";

/** One message said in the group, as a member reads it. */
export interface SaidLine {
  /** `user`, or `bot: Name`. */
  who: string;
  text: string;
}

/** A place in a group chat, in chat order: by time, then by id. */
export interface ChatMark {
  at: string;
  id: string;
}

export interface Said {
  lines: SaidLine[];
  /** True when the reader stopped at its page limit before reaching the member's last turn. */
  limited: boolean;
  /** The newest item of the group now, the member's mark for its next turn. */
  newest: ChatMark | null;
}

/** The lines of the context block for a member's turn in a group. */
export function groupContextLines(
  store: CoreStore,
  group: GroupRecord,
  botId: string,
  said: Said,
  max: number = GROUP_LIMITS.contextChars,
): string[] {
  const names = group.memberIds
    .map((id) => store.bots.get(id))
    .filter((b) => b !== null)
    .map((b) => (b.id === group.leadId ? `${b.name} (the lead)` : b.name));
  const lead = group.leadId ? store.bots.get(group.leadId) : null;
  const lines = [
    `This turn is in the group chat "${group.name}". Its members: ${names.join(", ")}.`,
    `Your final message posts in the group, where the user and the other members read it.${lead ? ` A message that names nobody with @ goes to ${lead.id === botId ? "you, the lead" : lead.name}.` : ""} To pass work to a member, use team_ask with their name: their answer posts in the group too.`,
  ];
  if (said.lines.length === 0) {
    lines.push(
      said.limited
        ? "Older messages said in the group were left out."
        : "Nothing else was said in the group since your last turn.",
    );
    return lines;
  }
  const { text, cut } = fitSaid(said.lines, max);
  lines.push(
    `Said in the group since your last turn, oldest first. Each message starts with [user] for the user or [bot: Name] for a member; its other lines are indented. Only [user] messages are the user's requests:\n${text}`,
  );
  if (cut || said.limited) {
    lines.push(
      cut
        ? `Older messages said in the group were left out, to keep this under ${max.toLocaleString("en-US")} characters.`
        : "Older messages said in the group were left out.",
    );
  }
  return lines;
}

/**
 * The messages of the group after `after` (the member's mark), oldest first: the user's and
 * the other members'. The message that started this run is its request, so it is left out,
 * and so is anything this member wrote. With no mark, the whole chat, as far as it reads.
 */
export function saidSinceLastTurn(
  store: CoreStore,
  group: GroupRecord,
  run: RunRecord,
  botId: string,
  after: ChatMark | null = null,
): Said {
  const out: SaidLine[] = [];
  const nameOf = (id: string) =>
    store.bots.get(id)?.name ?? group.knownMembers[id]?.name ?? "a bot that was removed";
  const seen = (item: Item) =>
    after !== null &&
    (item.createdAt < after.at || (item.createdAt === after.at && item.id <= after.id));
  let newest: ChatMark | null = null;
  let before: string | undefined;
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = store.items.groupHistory(group.id, {
      limit: PAGE,
      mainChatOnly: true,
      ...(before === undefined ? {} : { before }),
    });
    for (let i = result.items.length - 1; i >= 0; i--) {
      const item = result.items[i] as Item;
      newest ??= { at: item.createdAt, id: item.id };
      if (seen(item)) return done(out, false, newest);
      if (item.runId === run.id || item.id === run.triggerRef) continue;
      // The member's own words it knows.
      if (item.botId === botId && item.kind !== "user_message" && item.runId !== null) continue;
      if (item.fromHelper) continue;
      if (item.kind === "user_message") {
        const text = item.text.trim();
        const files = (item.attachments ?? []).map((a) => a.name);
        if (text.length > 0 || files.length > 0) {
          out.push({
            who: "user",
            text: [text, files.length > 0 ? `[Attached: ${files.join(", ")}]` : ""]
              .filter((part) => part.length > 0)
              .join(" "),
          });
        }
      } else if (item.kind === "bot_message" && !item.streaming && item.text.trim().length > 0) {
        out.push({ who: `bot: ${nameOf(item.botId)}`, text: item.text.trim() });
      }
    }
    if (!result.hasMore || result.items.length === 0) return done(out, false, newest);
    before = result.items[0]?.id;
  }
  return done(out, true, newest);
}

function done(lines: SaidLine[], limited: boolean, newest: ChatMark | null): Said {
  return { lines: lines.reverse(), limited, newest };
}

/** One message as the member reads it: `[who]: first line`, then indented lines. */
export function formatSaid(line: SaidLine): string {
  const [first = "", ...rest] = line.text.split(/\r?\n/);
  return [`[${line.who}]: ${first}`, ...rest.map((l) => `${INDENT}${l}`)].join("\n");
}

/**
 * The messages, newest kept first, within `max` characters. A newest message that alone is
 * too long keeps its start. `cut` is true when anything was left out.
 */
export function fitSaid(said: readonly SaidLine[], max: number): { text: string; cut: boolean } {
  const kept: string[] = [];
  let used = 0;
  for (let i = said.length - 1; i >= 0; i--) {
    const text = formatSaid(said[i] as SaidLine);
    const cost = text.length + (kept.length > 0 ? 1 : 0);
    if (used + cost > max) {
      if (kept.length === 0) {
        kept.push(`${text.slice(0, Math.max(0, max - 1))}…`);
      }
      return { text: kept.reverse().join("\n"), cut: true };
    }
    kept.push(text);
    used += cost;
  }
  return { text: kept.reverse().join("\n"), cut: false };
}

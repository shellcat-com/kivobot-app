import type { ExportPart, HandoffInclude, Item } from "@kivobot/contracts";
import { CoreError, notFound } from "../errors";
import { HANDOFF_PART_CHARS, stamp } from "../handoff/transcript";
import type { CoreStore, GroupRecord } from "../ports";

// A group chat as text (M2, T41): `groups.export` as Markdown, and the part a hand-off from
// a group carries. Like a bot's transcript: messages, tool titles, and notes; a helper's
// items, reasoning, plans, and cards are left out. Each line says who spoke.

const PAGE = 200;

type Kept = Extract<Item, { kind: "user_message" | "bot_message" | "tool_call" | "note" }>;

function kept(item: Item): item is Kept {
  if (item.fromHelper) return false;
  if (item.kind === "user_message")
    return item.text.trim().length > 0 || (item.attachments?.length ?? 0) > 0;
  if (item.kind === "bot_message") return !item.streaming && item.text.trim().length > 0;
  return item.kind === "tool_call" || item.kind === "note";
}

/** Every kept item of the group, oldest first. */
function readAll(store: CoreStore, groupId: string): Kept[] {
  const out: Kept[] = [];
  let before: string | undefined;
  for (;;) {
    const page = store.items.groupHistory(groupId, {
      limit: PAGE,
      mainChatOnly: true,
      ...(before === undefined ? {} : { before }),
    });
    for (let i = page.items.length - 1; i >= 0; i--) {
      const item = page.items[i] as Item;
      if (kept(item)) out.push(item);
    }
    if (!page.hasMore || page.items.length === 0) return out.reverse();
    before = page.items[0]?.id;
  }
}

function nameOf(store: CoreStore, group: GroupRecord, botId: string): string {
  return store.bots.get(botId)?.name ?? group.knownMembers[botId]?.name ?? "A bot that was removed";
}

function line(store: CoreStore, group: GroupRecord, item: Kept): string {
  switch (item.kind) {
    case "user_message": {
      const files = (item.attachments ?? []).map((a) => a.name);
      return ["User:", item.text.trim(), files.length ? `[Attached: ${files.join(", ")}]` : ""]
        .filter((part) => part.length > 0)
        .join(" ");
    }
    case "bot_message":
      return `${nameOf(store, group, item.botId)}: ${item.text.trim()}`;
    case "tool_call":
      return `${nameOf(store, group, item.botId)} used a tool: ${item.title} (${item.status})`;
    case "note":
      return `Note: ${item.text.trim()}`;
  }
}

/** `groups.export`: the whole group chat, or its last answer, as Markdown. */
export function exportGroup(
  store: CoreStore,
  groupId: string,
  part: ExportPart,
  timeZone: string,
): string {
  const group = store.groups.get(groupId);
  if (!group) throw notFound("That group");
  const items = readAll(store, groupId);
  if (part === "last_answer") {
    const answer = [...items].reverse().find((i) => i.kind === "bot_message");
    if (answer?.kind !== "bot_message") {
      throw new CoreError("not_found", `Nobody in ${group.name} has answered yet.`);
    }
    return `${answer.text.trim()}\n`;
  }
  const out = [`# Group chat: ${group.name}`, ""];
  for (const item of items) {
    const when = stamp(item.createdAt, timeZone);
    switch (item.kind) {
      case "user_message":
        out.push(`**You** · ${when}`, "");
        if (item.text.trim()) out.push(item.text.trim(), "");
        if (item.attachments?.length) {
          for (const a of item.attachments) out.push(`- Attached: ${a.name}`);
          out.push("");
        }
        break;
      case "bot_message":
        out.push(`**${nameOf(store, group, item.botId)}** · ${when}`, "", item.text.trim(), "");
        break;
      case "tool_call":
        out.push(
          `- ${nameOf(store, group, item.botId)} used a tool: ${item.title} (${item.status})`,
          "",
        );
        break;
      case "note":
        out.push(`_${item.text.trim().replace(/\n+/g, " ")}_`, "");
        break;
    }
  }
  if (items.length === 0) out.push("_No messages yet._", "");
  return out.join("\n");
}

/**
 * The part of a group chat a hand-off carries, cut to `max` characters. The whole chat keeps
 * its newest part; the last answer and the last task keep their start.
 */
export function groupHandoffPart(
  store: CoreStore,
  group: GroupRecord,
  include: HandoffInclude,
  max = HANDOFF_PART_CHARS,
): string {
  const items = readAll(store, group.id);
  let text = "";
  if (include === "last_answer") {
    const answer = [...items].reverse().find((i) => i.kind === "bot_message");
    text = answer ? line(store, group, answer) : "";
  } else {
    const start =
      include === "all"
        ? 0
        : Math.max(
            0,
            items.findLastIndex((i) => i.kind === "user_message"),
          );
    text = items
      .slice(start)
      .filter((i) => i.kind !== "note")
      .map((i) => line(store, group, i))
      .join("\n\n");
  }
  if (text.length <= max) return text;
  const marker = include === "all" ? "[The start of the chat is left out.]\n\n" : "";
  const tail = include === "all" ? "" : "\n\n[The rest is left out.]";
  const room = Math.max(0, max - marker.length - tail.length);
  return include === "all"
    ? `${marker}${text.slice(text.length - room)}`
    : `${text.slice(0, room)}${tail}`;
}

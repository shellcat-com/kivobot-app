import type { Bot, ExportPart, HandoffInclude, Item } from "@kivobot/contracts";
import { CoreError, notFound } from "../errors";
import type { CoreStore } from "../ports";

// Turning a chat into text: the compact transcript `chat_read` returns, the included part of a
// hand-off, and `chat.export` as Markdown. Only the main chat counts: a helper's items, the
// bot's reasoning, plans, and cards are left out.

/** A hand-off carries at most this much of the source chat (master plan 4.18). */
export const HANDOFF_PART_CHARS = 6_000;
/** `chat_read` returns at most this much per call. */
export const CHAT_READ_CHARS = 8_000;
/** One message in a `chat_read` transcript is cut to this many characters. */
const MESSAGE_CHARS = 2_000;
const PAGE = 200;

type Kept = Extract<Item, { kind: "user_message" | "bot_message" | "tool_call" | "note" }>;

/** The items a transcript shows: messages, tool titles, and notes. */
function kept(item: Item): item is Kept {
  if (item.fromHelper) return false;
  if (item.kind === "user_message")
    return item.text.trim().length > 0 || (item.attachments?.length ?? 0) > 0;
  if (item.kind === "bot_message") return !item.streaming && item.text.trim().length > 0;
  return item.kind === "tool_call" || item.kind === "note";
}

/**
 * Reads the chat backwards from `before` (or the newest item) and returns at most `count`
 * kept items, oldest first, and whether older ones exist.
 */
function readBack(
  store: CoreStore,
  botId: string,
  count: number,
  before?: string,
): { items: Kept[]; hasMore: boolean } {
  const out: Kept[] = [];
  let cursor = before;
  for (;;) {
    const page = store.items.history(botId, {
      limit: PAGE,
      mainChatOnly: true,
      ...(cursor === undefined ? {} : { before: cursor }),
    });
    for (let i = page.items.length - 1; i >= 0; i--) {
      const item = page.items[i] as Item;
      if (!kept(item)) continue;
      if (out.length === count) return { items: out.reverse(), hasMore: true };
      out.push(item);
    }
    if (!page.hasMore || page.items.length === 0) return { items: out.reverse(), hasMore: false };
    cursor = page.items[0]?.id;
  }
}

/** Every kept item of the chat, oldest first. */
function readAll(store: CoreStore, botId: string): Kept[] {
  return readBack(store, botId, Number.MAX_SAFE_INTEGER).items;
}

function line(item: Kept, bot: Bot, cut: number): string {
  switch (item.kind) {
    case "user_message":
      return ["User:", clip(item.text.trim(), cut), attachedNote(item)]
        .filter((part) => part.length > 0)
        .join(" ");
    case "bot_message":
      return `${bot.name}: ${clip(item.text.trim(), cut)}`;
    case "tool_call":
      return `${bot.name} used a tool: ${item.title} (${item.status})`;
    case "note":
      return `Note: ${clip(item.text.trim(), cut)}`;
  }
}

/** The names of a message's attached files, for a transcript (T38). Never their content. */
function attachedNote(item: Extract<Item, { kind: "user_message" }>): string {
  const names = (item.attachments ?? []).map((a) => a.name);
  return names.length === 0 ? "" : `[Attached: ${names.join(", ")}]`;
}

// ---- chat_read ----

export interface ChatReadPage {
  text: string;
  /** How many items the text holds. */
  count: number;
  /** The oldest item in the text, to pass as `before` for the next page. null when none. */
  oldestId: string | null;
  hasMore: boolean;
}

/**
 * A compact transcript of the source bot's chat for `chat_read`: the newest `count` items
 * before `before`, cut to 8,000 characters by leaving out the oldest lines.
 */
export function chatReadPage(
  store: CoreStore,
  source: Bot,
  query: { count: number; before?: string },
  timeZone: string,
): ChatReadPage {
  if (query.before !== undefined) {
    const anchor = store.items.get(query.before);
    if (!anchor || anchor.botId !== source.id) {
      throw new CoreError("invalid", `That point is not in ${source.name}'s chat.`);
    }
  }
  const read = readBack(store, source.id, query.count, query.before);
  const lines: string[] = [];
  const header = `${source.name}'s chat, oldest first.`;
  // Room for the header and the line about older items.
  let budget = CHAT_READ_CHARS - header.length - 200;
  let taken = 0;
  for (let i = read.items.length - 1; i >= 0; i--) {
    const item = read.items[i] as Kept;
    const text = `[${stamp(item.createdAt, timeZone)}] ${line(item, source, MESSAGE_CHARS)}`;
    if (text.length + 1 > budget) break;
    budget -= text.length + 1;
    lines.unshift(text);
    taken++;
  }
  const shown = read.items.slice(read.items.length - taken);
  const oldestId = shown[0]?.id ?? null;
  const hasMore = read.hasMore || taken < read.items.length;
  const parts = [header, ""];
  if (lines.length === 0) parts.push("There is nothing in this part of the chat.");
  else parts.push(...lines);
  if (hasMore && oldestId) {
    parts.push(
      "",
      `Older items exist. To read them, call chat_read again with before "${oldestId}".`,
    );
  }
  return { text: parts.join("\n"), count: taken, oldestId, hasMore };
}

// ---- hand-off ----

/**
 * The part of the source chat a hand-off carries, cut to `max` characters (6,000 unless the
 * caller has less room). The whole chat keeps its newest part. The last answer and the last task keep their start.
 */
export function handoffPart(
  store: CoreStore,
  source: Bot,
  include: HandoffInclude,
  max = HANDOFF_PART_CHARS,
): string {
  const items = readAll(store, source.id);
  let text = "";
  if (include === "last_answer") {
    const answer = [...items].reverse().find((i) => i.kind === "bot_message");
    text = answer?.kind === "bot_message" ? answer.text.trim() : "";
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
      .map((i) => line(i, source, Number.MAX_SAFE_INTEGER))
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

// ---- chat.export ----

/** `chat.export`: the whole chat, or its last answer, as Markdown. */
export function exportChat(
  store: CoreStore,
  botId: string,
  part: ExportPart,
  timeZone: string,
): string {
  const bot = store.bots.get(botId);
  if (!bot) throw notFound("That bot");
  const items = readAll(store, botId);
  if (part === "last_answer") {
    const answer = [...items].reverse().find((i) => i.kind === "bot_message");
    if (answer?.kind !== "bot_message") {
      throw new CoreError("not_found", `${bot.name} has not answered yet.`);
    }
    return `${answer.text.trim()}\n`;
  }
  const out = [`# Chat with ${bot.name}`, ""];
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
        out.push(`**${bot.name}** · ${when}`, "", item.text.trim(), "");
        break;
      case "tool_call":
        out.push(`- Tool: ${item.title} (${item.status})`, "");
        break;
      case "note":
        out.push(`_${item.text.trim().replace(/\n+/g, " ")}_`, "");
        break;
    }
  }
  if (items.length === 0) out.push("_No messages yet._", "");
  return out.join("\n");
}

// ---- helpers ----

/** A time as `YYYY-MM-DD HH:mm` in the user's time zone. */
export function stamp(at: string, timeZone: string): string {
  const ms = Date.parse(at);
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    }).formatToParts(ms);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    return `${get("year")}-${get("month")}-${get("day")} ${get("hour")}:${get("minute")}`;
  } catch {
    return new Date(ms).toISOString().slice(0, 16).replace("T", " ");
  }
}

function clip(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** The first few non-empty lines of a text, cut to `max` characters. */
export function firstLines(text: string, lines = 4, max = 600): string {
  const kept = text
    .split("\n")
    .map((l) => l.trimEnd())
    .filter((l) => l.trim().length > 0)
    .slice(0, lines)
    .join("\n");
  return kept.length > max ? `${kept.slice(0, max - 1)}…` : kept;
}

import { readFileSync } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Attachment, Bot, ChatClearPhase, DataPath, Item } from "@kivobot/contracts";
import type { Runtime } from "@kivobot/core";
import { stamp } from "@kivobot/core/handoff";
import type { CoreStore, GroupRecord } from "@kivobot/core/ports";
import { ACTIVE_STATUSES, dayIn } from "@kivobot/core/runs";
import { attachmentsOf } from "../attachments";
import { tildePath, VERSION } from "../config";
import { daemonPagesOf, exportPages } from "../pages";
import { type HandlerMap, RpcFailure } from "./types";
import { makeZip, type ZipEntry } from "./zip";

// data.* (M2, T35): where things live, export a bot's chat, and clear it with Undo. T46 adds
// the same zip export for a group chat.

/** How long a cleared chat can come back. The rows stay in the database until then. */
export const UNDO_MS = 10_000;
/**
 * A chat whose items hold more than this is refused before anything is built: the Markdown,
 * the JSON, and the zip would each hold a copy, and the page one more.
 */
export const MAX_EXPORT_RAW_BYTES = 100 * 1024 * 1024;
/** Counting a folder stops after this long or this many entries, and the size shows unknown. */
const SIZE_BUDGET_MS = 2_000;
const SIZE_MAX_ENTRIES = 200_000;

export const handlers: HandlerMap = {
  "data.paths": async (_params, ctx) => {
    const { config, store } = ctx;
    const logs = join(dirname(store.path), "logs");
    const deadline = Date.now() + SIZE_BUDGET_MS;
    const entry = async (kind: DataPath["kind"], path: string): Promise<DataPath> => ({
      kind,
      path: tildePath(path),
      bytes: await folderBytes(path, deadline),
    });
    const paths = await Promise.all([
      entry("data", config.dataDir),
      Promise.resolve<DataPath>({
        kind: "database",
        path: tildePath(store.path),
        bytes: store.sizeBytes(),
      }),
      entry("workspaces", config.workspaceRoot),
      entry("logs", logs),
      entry("appIcons", join(config.dataDir, "app-icons")),
    ]);
    return { paths };
  },

  "data.exportBot": (params, ctx) => {
    const { store, runtime } = ctx;
    const bot = store.bots.get(params.botId);
    if (!bot) throw new RpcFailure("not_found", "That bot was not found.");
    const timeZone = runtime.settings().timeZone;
    const now = runtime.clock.now();
    // One list for both files: what the chat shows now, helpers' items included, without a
    // chat cleared moments ago.
    const items = exportItems(store, bot.id, hiddenUpTo(runtime, bot.id));
    const itemBytes = items.reduce((n, i) => n + Buffer.byteLength(JSON.stringify(i)), 0);
    // Attached files (T38) go in too, in chat order, while the export stays under its cap.
    const files = exportFiles(items, MAX_EXPORT_RAW_BYTES - itemBytes, (a) =>
      readAttachment(runtime, bot.id, a),
    );
    // Shared pages (T50): the newest version of each, in what room is left.
    const pages = exportPages(
      daemonPagesOf(runtime)?.service ?? null,
      items,
      MAX_EXPORT_RAW_BYTES - itemBytes - entryBytes(files.entries),
    );
    const json = {
      kivobot: VERSION,
      exportedAt: new Date(now).toISOString(),
      bot: { id: bot.id, name: bot.name, slug: bot.slug },
      items,
      files: [...files.list.values()].map((f) => ({
        attachmentId: f.attachment.id,
        name: f.attachment.name,
        file: f.path,
        left: f.left,
      })),
      pages: pages.pages,
    };
    const base = `${bot.slug}-chat`;
    const zip = makeZip([
      {
        name: `${base}.md`,
        data: new TextEncoder().encode(
          [chatMarkdown(bot, items, timeZone, files.list), ...pages.markdown].join("\n"),
        ),
      },
      {
        name: `${base}.json`,
        data: new TextEncoder().encode(`${JSON.stringify(json, null, 2)}\n`),
      },
      ...files.entries,
      ...pages.entries,
    ]);
    return {
      fileName: `${base}-${dayIn(now, timeZone)}.zip`,
      zipBase64: Buffer.from(zip).toString("base64"),
      bytes: zip.length,
    };
  },

  "data.exportGroup": (params, ctx) => {
    const { store, runtime } = ctx;
    const group = store.groups.get(params.groupId);
    if (!group) throw new RpcFailure("not_found", "That group was not found.");
    const timeZone = runtime.settings().timeZone;
    const now = runtime.clock.now();
    const items = readItems(
      (before) =>
        store.items.groupHistory(group.id, {
          limit: PAGE,
          mainChatOnly: false,
          ...(before === undefined ? {} : { before }),
        }),
      null,
      MAX_EXPORT_RAW_BYTES,
    );
    const itemBytes = items.reduce((n, i) => n + Buffer.byteLength(JSON.stringify(i)), 0);
    // A file is kept with the bot the message went to, so it is read from that bot.
    const files = exportFiles(items, MAX_EXPORT_RAW_BYTES - itemBytes, (a) => {
      const owner = items.find(
        (i) => i.kind === "user_message" && i.attachments?.some((x) => x.id === a.id),
      );
      return owner ? readAttachment(runtime, owner.botId, a) : null;
    });
    // Pages shared in the group (T50), as for a bot's chat.
    const pages = exportPages(
      daemonPagesOf(runtime)?.service ?? null,
      items,
      MAX_EXPORT_RAW_BYTES - itemBytes - entryBytes(files.entries),
    );
    const members = Object.entries(group.knownMembers).map(([id, m]) => ({
      id,
      name: store.bots.get(id)?.name ?? m.name,
      inGroup: group.memberIds.includes(id),
    }));
    const json = {
      kivobot: VERSION,
      exportedAt: new Date(now).toISOString(),
      group: { id: group.id, name: group.name, leadId: group.leadId, members },
      items,
      files: [...files.list.values()].map((f) => ({
        attachmentId: f.attachment.id,
        name: f.attachment.name,
        file: f.path,
        left: f.left,
      })),
      pages: pages.pages,
    };
    const base = `${fileSlug(group.name, "group")}-chat`;
    const zip = makeZip([
      {
        name: `${base}.md`,
        data: new TextEncoder().encode(
          [groupMarkdown(store, group, items, timeZone, files.list), ...pages.markdown].join("\n"),
        ),
      },
      {
        name: `${base}.json`,
        data: new TextEncoder().encode(`${JSON.stringify(json, null, 2)}\n`),
      },
      ...files.entries,
      ...pages.entries,
    ]);
    return {
      fileName: `${base}-${dayIn(now, timeZone)}.zip`,
      zipBase64: Buffer.from(zip).toString("base64"),
      bytes: zip.length,
    };
  },

  "data.clearHistory": (params, ctx) => {
    const { store, runtime } = ctx;
    const bot = store.bots.get(params.botId);
    if (!bot) throw new RpcFailure("not_found", "That bot was not found.");
    const clears = clearsOf(runtime);
    if (params.undo) return { count: clears.undo(bot.id), undoUntil: null };
    const busy = store.runs
      .listByStatus(["queued", ...ACTIVE_STATUSES])
      .some((r) => r.botId === bot.id);
    if (busy)
      throw new RpcFailure(
        "conflict",
        `${bot.name} is working. Stop it first, then clear the chat.`,
      );
    return clears.clear(bot);
  },
};

// ---- clearing with Undo ----

interface PendingClear {
  upTo: string;
  count: number;
  preview: string;
  timer: ReturnType<typeof setTimeout>;
}

/**
 * The chats cleared in the last 10 seconds, per daemon. Their rows stay hidden from
 * `chat.history` and are deleted when the time is up, unless Undo brings them back first.
 * Each step sends `chat.cleared`, so every open page hides, reloads, or forgets that chat.
 */
export class HistoryClears {
  private readonly pending = new Map<string, PendingClear>();

  constructor(
    private readonly runtime: Runtime,
    private readonly undoMs = UNDO_MS,
  ) {}

  clear(bot: Bot): { count: number; undoUntil: string | null } {
    const { store } = this.runtime;
    // A second clear inside the window first deletes what the first one hid.
    this.finish(bot.id);
    const upTo = store.items.latestCreatedAt(bot.id);
    if (upTo === null) return { count: 0, undoUntil: null };
    const count = countItems(store, bot.id, upTo);
    const timer = setTimeout(() => this.finish(bot.id), this.undoMs);
    timer.unref?.();
    this.pending.set(bot.id, { upTo, count, preview: bot.status.preview, timer });
    this.announce(bot.id, upTo, "hidden", { to: "" });
    return { count, undoUntil: new Date(this.runtime.clock.now() + this.undoMs).toISOString() };
  }

  /** Brings a cleared chat back. 0 when the window has passed or nothing was cleared. */
  undo(botId: string): number {
    const pending = this.pending.get(botId);
    if (!pending) return 0;
    clearTimeout(pending.timer);
    this.pending.delete(botId);
    // The old preview comes back only while nothing newer took its place.
    this.announce(botId, pending.upTo, "restored", { to: pending.preview, onlyIfEmpty: true });
    return pending.count;
  }

  /** The newest time hidden for this bot, or null. */
  hiddenUpTo(botId: string): string | null {
    return this.pending.get(botId)?.upTo ?? null;
  }

  /** Deletes the hidden rows now. */
  finish(botId: string): void {
    const pending = this.pending.get(botId);
    if (!pending) return;
    clearTimeout(pending.timer);
    this.pending.delete(botId);
    try {
      this.runtime.store.items.deleteForBot(botId, pending.upTo);
      this.announce(botId, pending.upTo, "deleted");
    } catch (error) {
      this.runtime.log.warn("data.clear_failed", { botId, message: String(error) });
    }
  }

  /** Deletes every hidden chat now. The daemon calls it as it stops, so none comes back. */
  finishAll(): void {
    for (const botId of [...this.pending.keys()]) this.finish(botId);
  }

  private announce(
    botId: string,
    upTo: string,
    phase: ChatClearPhase,
    preview?: { to: string; onlyIfEmpty?: boolean },
  ): void {
    const { store, hub } = this.runtime;
    hub.commit((emit) => {
      emit({ type: "chat.cleared", botId, upTo, phase });
      if (!preview) return;
      const bot = store.bots.get(botId);
      if (!bot || bot.status.preview === preview.to) return;
      if (preview.onlyIfEmpty && bot.status.preview !== "") return;
      const next = { ...bot, status: { ...bot.status, preview: preview.to } };
      store.bots.update(next);
      emit({ type: "bot.updated", bot: next });
    });
  }
}

const clearsByRuntime = new WeakMap<Runtime, HistoryClears>();

export function clearsOf(runtime: Runtime): HistoryClears {
  let clears = clearsByRuntime.get(runtime);
  if (!clears) {
    clears = new HistoryClears(runtime);
    clearsByRuntime.set(runtime, clears);
  }
  return clears;
}

/** Deletes every chat cleared in the last 10 seconds. For the daemon's shutdown. */
export function finishClears(runtime: Runtime): void {
  clearsByRuntime.get(runtime)?.finishAll();
}

function hiddenUpTo(runtime: Runtime, botId: string): string | null {
  return clearsByRuntime.get(runtime)?.hiddenUpTo(botId) ?? null;
}

/**
 * A page of `chat.history` without the rows of a chat cleared moments ago. Those are always
 * the oldest, so once any is left out there is nothing older to load.
 */
export function withoutCleared(
  runtime: Runtime,
  botId: string,
  page: { items: Item[]; hasMore: boolean },
): { items: Item[]; hasMore: boolean } {
  const upTo = hiddenUpTo(runtime, botId);
  if (upTo === null) return page;
  const cut = Date.parse(upTo);
  const items = page.items.filter((i) => Date.parse(i.createdAt) > cut);
  return items.length === page.items.length ? page : { items, hasMore: false };
}

// ---- reading ----

const PAGE = 200;

/**
 * Every item of the bot's chat for an export, oldest first, helpers' items included, newer
 * than `hiddenUpTo` when it is set. Counts the bytes while it reads and refuses a chat over
 * `maxBytes` before anything else is built.
 */
export function exportItems(
  store: CoreStore,
  botId: string,
  hiddenUpTo: string | null,
  maxBytes = MAX_EXPORT_RAW_BYTES,
): Item[] {
  return readItems(
    (before) =>
      store.items.history(botId, {
        limit: PAGE,
        mainChatOnly: false,
        ...(before === undefined ? {} : { before }),
      }),
    hiddenUpTo,
    maxBytes,
  );
}

/** Reads pages from newest to oldest, as `exportItems` describes, from any chat. */
function readItems(
  read: (before: string | undefined) => { items: Item[]; hasMore: boolean },
  hiddenUpTo: string | null,
  maxBytes: number,
): Item[] {
  const cut = hiddenUpTo === null ? Number.NEGATIVE_INFINITY : Date.parse(hiddenUpTo);
  const pages: Item[][] = [];
  let bytes = 0;
  let before: string | undefined;
  for (;;) {
    const page = read(before);
    const kept = page.items.filter((i) => Date.parse(i.createdAt) > cut);
    for (const item of kept) bytes += Buffer.byteLength(JSON.stringify(item));
    if (bytes > maxBytes)
      throw new RpcFailure("invalid", "This chat is too long to export in one file.");
    pages.unshift(kept);
    const first = page.items[0];
    // Pages go from newest to oldest: once one reaches hidden rows, the rest are hidden too.
    if (!page.hasMore || !first || kept.length < page.items.length) break;
    before = first.id;
  }
  return pages.flat();
}

/** The bytes of some zip entries together (T50: what room the pages have left). */
function entryBytes(entries: readonly ZipEntry[]): number {
  return entries.reduce((n, e) => n + e.data.byteLength, 0);
}

// ---- attached files in an export (T38) ----

/** Why an attached file is not in the zip. */
export type FileLeft = "too_big" | "missing";

export interface ExportedFile {
  attachment: Attachment;
  /** Its name inside the zip, or null when it was left out. */
  path: string | null;
  left: FileLeft | null;
}

/** The bytes of an attached file, or null when it is gone from the data folder. */
function readAttachment(
  runtime: Runtime,
  botId: string,
  attachment: Attachment,
): Uint8Array | null {
  const found = attachmentsOf(runtime)?.files.get(botId, attachment.id);
  if (!found) return null;
  try {
    return readFileSync(found.file);
  } catch {
    return null;
  }
}

/** A file's name in the zip: its id keeps two files with one name apart. */
export function zipFileName(attachment: Attachment): string {
  const safe = attachment.name.replace(/[^\p{L}\p{N}._-]+/gu, "_").slice(0, 120);
  return `attachments/${attachment.id}-${safe || "file"}`;
}

/**
 * The attached files of the chat's messages, in chat order. A file goes in while the total
 * stays within `budget` bytes; one that does not fit is left out and listed as such, and a
 * smaller one after it may still go in.
 */
export function exportFiles(
  items: Item[],
  budget: number,
  read: (attachment: Attachment) => Uint8Array | null,
): { list: Map<string, ExportedFile>; entries: ZipEntry[] } {
  const list = new Map<string, ExportedFile>();
  const entries: ZipEntry[] = [];
  let room = budget;
  for (const item of items) {
    if (item.kind !== "user_message") continue;
    for (const attachment of item.attachments ?? []) {
      if (list.has(attachment.id)) continue;
      if (attachment.bytes > room) {
        list.set(attachment.id, { attachment, path: null, left: "too_big" });
        continue;
      }
      const data = read(attachment);
      if (data === null) {
        list.set(attachment.id, { attachment, path: null, left: "missing" });
        continue;
      }
      if (data.byteLength > room) {
        list.set(attachment.id, { attachment, path: null, left: "too_big" });
        continue;
      }
      room -= data.byteLength;
      const path = zipFileName(attachment);
      entries.push({ name: path, data });
      list.set(attachment.id, { attachment, path, left: null });
    }
  }
  return { list, entries };
}

function fileLine(attachment: Attachment, files?: Map<string, ExportedFile>): string {
  const file = files?.get(attachment.id);
  if (file?.path) return `- Attached: [${attachment.name}](${encodeURI(file.path)})`;
  if (file?.left === "too_big")
    return `- Attached: ${attachment.name} (not in this export: it would pass the size limit)`;
  if (file?.left === "missing")
    return `- Attached: ${attachment.name} (not in this export: the file is gone)`;
  return `- Attached: ${attachment.name}`;
}

/** The chat as Markdown, from the same items as the JSON. */
export function chatMarkdown(
  bot: Bot,
  items: Item[],
  timeZone: string,
  files?: Map<string, ExportedFile>,
): string {
  const out = [`# Chat with ${bot.name}`, ""];
  for (const item of items) {
    const when = stamp(item.createdAt, timeZone);
    const helper = item.fromHelper ? " (helper)" : "";
    switch (item.kind) {
      case "user_message":
        out.push(`**You** · ${when}`, "");
        if (item.text.trim()) out.push(item.text.trim(), "");
        if (item.attachments?.length) {
          for (const attachment of item.attachments) out.push(fileLine(attachment, files));
          out.push("");
        }
        break;
      case "bot_message":
        out.push(`**${bot.name}${helper}** · ${when}`, "", item.text.trim(), "");
        break;
      case "tool_call":
        out.push(`- Tool${helper}: ${item.title} (${item.status})`, "");
        break;
      case "note":
        out.push(`_${item.text.trim().replace(/\n+/g, " ")}_`, "");
        break;
      case "helper":
        out.push(`- Helper: ${item.title}`, "");
        break;
      default:
        break;
    }
  }
  if (items.length === 0) out.push("_No messages yet._", "");
  return out.join("\n");
}

/** A group chat as Markdown: each message under the name of who wrote it. */
export function groupMarkdown(
  store: CoreStore,
  group: GroupRecord,
  items: Item[],
  timeZone: string,
  files?: Map<string, ExportedFile>,
): string {
  const nameOf = (botId: string) =>
    store.bots.get(botId)?.name ?? group.knownMembers[botId]?.name ?? "A bot that was removed";
  const out = [`# ${group.name}`, ""];
  const names = group.memberIds.map(nameOf);
  if (names.length > 0) out.push(`Bots: ${names.join(", ")}`, "");
  for (const item of items) {
    const when = stamp(item.createdAt, timeZone);
    const helper = item.fromHelper ? " (helper)" : "";
    switch (item.kind) {
      case "user_message":
        out.push(`**You** · ${when}`, "");
        if (item.text.trim()) out.push(item.text.trim(), "");
        if (item.attachments?.length) {
          for (const attachment of item.attachments) out.push(fileLine(attachment, files));
          out.push("");
        }
        break;
      case "bot_message":
        out.push(`**${nameOf(item.botId)}${helper}** · ${when}`, "", item.text.trim(), "");
        break;
      case "tool_call":
        out.push(`- ${nameOf(item.botId)}, tool${helper}: ${item.title} (${item.status})`, "");
        break;
      case "note":
        out.push(`_${item.text.trim().replace(/\n+/g, " ")}_`, "");
        break;
      case "helper":
        out.push(`- ${nameOf(item.botId)}, helper: ${item.title}`, "");
        break;
      default:
        break;
    }
  }
  if (items.length === 0) out.push("_No messages yet._", "");
  return out.join("\n");
}

/** Letters, digits, and dashes for a file name, or `fallback` when nothing is left. */
export function fileSlug(name: string, fallback: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60);
  return slug || fallback;
}

function countItems(store: CoreStore, botId: string, upTo: string): number {
  const cut = Date.parse(upTo);
  let n = 0;
  let before: string | undefined;
  for (;;) {
    const page = store.items.history(botId, {
      limit: PAGE,
      mainChatOnly: false,
      ...(before === undefined ? {} : { before }),
    });
    n += page.items.filter((i) => Date.parse(i.createdAt) <= cut).length;
    const first = page.items[0];
    if (!page.hasMore || !first) break;
    before = first.id;
  }
  return n;
}

/** The bytes under a folder: 0 when it is not made yet, null when too large to count in time. */
export async function folderBytes(
  path: string,
  deadline: number,
  maxEntries = SIZE_MAX_ENTRIES,
): Promise<number | null> {
  try {
    const top = await lstat(path);
    if (!top.isDirectory()) return top.size;
  } catch {
    // Not made yet, such as the app icons before the first logo.
    return 0;
  }
  let total = 0;
  let seen = 0;
  const stack = [path];
  while (stack.length > 0) {
    const dir = stack.pop() as string;
    let entries: import("node:fs").Dirent[];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      seen += 1;
      if (seen > maxEntries || Date.now() > deadline) return null;
      const full = join(dir, e.name);
      // Links are not followed: a link to a large folder is not part of KivoBot's data.
      if (e.isSymbolicLink()) continue;
      if (e.isDirectory()) stack.push(full);
      else if (e.isFile()) {
        try {
          total += (await lstat(full)).size;
        } catch {
          // Gone since the listing.
        }
      }
    }
  }
  return total;
}

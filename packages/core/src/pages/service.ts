import {
  type ItemBase,
  PAGE_LIMITS,
  type PageItem,
  type PageStatus,
  type PageVersion,
} from "@kivobot/contracts";
import { CoreError } from "../errors";
import { newId } from "../ids";
import { ENDED_STATUSES, makeItem } from "../runs";
import type { Runtime } from "../runtime";
import { cleanLine } from "./entities";
import type { LiveFile, PageFiles, PageOthers, PageRecord } from "./files";
import { extensionOf, maxBytesFor, megabytes, pageKindOf } from "./kinds";

// The pages a bot shares (M2, T50). Sharing a file saves a copy as version 1 and puts a `page`
// card in the chat. Sharing the same path again, or a change found when one of the bot's runs
// ends, saves the next version; the card is updated in place. A file that is gone marks the
// card `missing`, and its versions stay readable. Versions are copies of their own, not T39
// checkpoints: at most 20 per page and 200 MB per bot, and the oldest go first, never the
// newest of a page.

export const PAGE_WORDS = {
  outside: (folder: string) =>
    `That file is outside your folder. Save it inside ${folder} and share it again.`,
  link: (folder: string) =>
    `That path goes through a link. Save the file itself inside ${folder} and share it again.`,
  missing: (path: string) =>
    `There is no file at ${path}. Save the file there first, then share it again.`,
  folder: (path: string) =>
    `${path} is a folder. Share one file from it, such as its index.html or a Markdown file.`,
  wrongType:
    "Pages can be Markdown, HTML, PDF, CSV, PNG, JPEG, GIF, or WebP. Save the file as one of those and share it again.",
  tooBig: (bytes: number) =>
    `The file is ${megabytes(bytes)}. Pages can be up to 20 MB, or 5 MB for text. Make it smaller and share it again.`,
  tooMany: `You have shared ${PAGE_LIMITS.pagesPerBot} pages, the most one bot can keep. Share a new version of a page you shared before instead.`,
  tooManyBytes:
    "Your pages already use 200 MB, the most one bot can keep. Make the file smaller, or share a new version of a page you shared before.",
  emptyTitle: "Give the page a title of 1 to 80 characters.",
  emptySummary: "Give the page a summary of 1 to 200 characters.",
} as const;

export interface ShareInput {
  botId: string;
  /** The run the tool call came in, or null between turns. */
  run: { id: string; groupId?: string | null } | null;
  sessionId: string | null;
  path: string;
  title: string;
  summary: string;
}

export interface ShareResult {
  page: PageItem;
  /** true for a page shared for the first time. */
  created: boolean;
  /** false when the file had not changed since the newest version. */
  changed: boolean;
}

export interface PagesServiceOptions {
  /** For tests. Defaults to `PAGE_LIMITS`. */
  limits?: { versionsPerPage?: number; pagesPerBot?: number; botBytes?: number };
}

const iso = (ms: number) => new Date(ms).toISOString();

const NO_OTHERS: PageOthers = { signature: "", bytes: 0 };

function statusFor(versions: readonly PageVersion[]): PageStatus {
  return (versions.at(-1)?.version ?? 1) > 1 ? "updated" : "shared";
}

/** The newest version of a page. Records always hold one. */
function newest(record: PageRecord): PageVersion {
  const last = record.versions.at(-1);
  if (!last) throw new Error(`page ${record.id} has no version`);
  return last;
}

export class PagesService {
  private readonly byBot = new Map<string, PageRecord[]>();
  private readonly owner = new Map<string, string>();
  private readonly limits: { versionsPerPage: number; pagesPerBot: number; botBytes: number };
  private detach: (() => void) | null = null;

  constructor(
    private readonly runtime: Runtime,
    readonly files: PageFiles,
    options: PagesServiceOptions = {},
  ) {
    this.limits = {
      versionsPerPage: options.limits?.versionsPerPage ?? PAGE_LIMITS.versionsPerPage,
      pagesPerBot: options.limits?.pagesPerBot ?? PAGE_LIMITS.pagesPerBot,
      botBytes: options.limits?.botBytes ?? PAGE_LIMITS.botBytes,
    };
  }

  /** Reads every bot's pages and follows run ends and deleted bots. */
  start(): void {
    if (this.detach) return;
    for (const bot of this.runtime.store.bots.list()) this.records(bot.id);
    this.detach = this.runtime.hub.subscribe({
      event: (_seq, event) => {
        if (event.type === "run.updated" && ENDED_STATUSES.includes(event.run.status)) {
          const botId = event.run.botId;
          // Not inside the listener: saving a version commits an item update.
          setTimeout(() => this.checkBot(botId), 0);
        } else if (event.type === "bot.deleted") {
          this.removeBot(event.botId);
        }
      },
    });
  }

  stop(): void {
    this.detach?.();
    this.detach = null;
  }

  // ---- reading ----

  /** A bot's pages, oldest first. */
  records(botId: string): PageRecord[] {
    let list = this.byBot.get(botId);
    if (!list) {
      try {
        list = this.files.load(botId);
      } catch (error) {
        this.runtime.log.warn("pages.load_failed", { botId, message: String(error) });
        list = [];
      }
      this.byBot.set(botId, list);
      for (const record of list) this.owner.set(record.id, botId);
    }
    return list;
  }

  record(pageId: string): PageRecord | null {
    const botId = this.owner.get(pageId);
    if (!botId) return null;
    return this.records(botId).find((r) => r.id === pageId) ?? null;
  }

  /** The page card and its versions, oldest first. Throws `not_found`. */
  get(pageId: string): { page: PageItem; versions: PageVersion[]; record: PageRecord } {
    const record = this.record(pageId);
    if (!record) throw new CoreError("not_found", "That page was not found.");
    return { page: this.itemOf(record), versions: [...record.versions], record };
  }

  /** One version of a page (the newest when left out). Throws `not_found`. */
  version(record: PageRecord, version?: number): PageVersion {
    if (version === undefined) return newest(record);
    const found = record.versions.find((v) => v.version === version);
    if (!found) {
      throw new CoreError(
        "not_found",
        `Version ${version} of this page is no longer kept. The oldest go after ${this.limits.versionsPerPage} versions.`,
      );
    }
    return found;
  }

  /** The full path of a version copy. */
  versionPath(record: PageRecord, version: PageVersion): string {
    return this.files.versionPath(record.botId, record.id, version.version, record.ext);
  }

  /** The live file of a page, or null when it is gone. */
  liveFile(record: PageRecord): LiveFile | null {
    const bot = this.runtime.store.bots.get(record.botId);
    if (!bot) return null;
    return this.files.stat(bot.workspacePath, record.path);
  }

  /** The bot's workspace folder, or null when the bot is gone. */
  workspaceOf(record: PageRecord): string | null {
    return this.runtime.store.bots.get(record.botId)?.workspacePath ?? null;
  }

  // ---- sharing ----

  /** `page_share`: a new page, or a new version of the page at the same path. */
  share(input: ShareInput): ShareResult {
    const bot = this.runtime.store.bots.get(input.botId);
    if (!bot) throw new CoreError("not_found", "That bot was not found.");
    const title = cleanLine(input.title, PAGE_LIMITS.title);
    const summary = cleanLine(input.summary, PAGE_LIMITS.summary);
    if (!title) throw new CoreError("invalid", PAGE_WORDS.emptyTitle);
    if (!summary) throw new CoreError("invalid", PAGE_WORDS.emptySummary);
    const folder = this.files.folderLabel(bot.workspacePath);
    const found = this.files.locate(bot.workspacePath, input.path);
    if (!found.ok) {
      switch (found.problem) {
        case "outside":
          throw new CoreError("invalid", PAGE_WORDS.outside(folder));
        case "link":
          throw new CoreError("invalid", PAGE_WORDS.link(folder));
        case "folder":
          throw new CoreError("invalid", PAGE_WORDS.folder(input.path));
        case "missing":
          throw new CoreError("not_found", PAGE_WORDS.missing(input.path));
      }
    }
    const fileName = found.rel.split("/").at(-1) ?? found.rel;
    const kind = pageKindOf(fileName);
    if (!kind) throw new CoreError("invalid", PAGE_WORDS.wrongType);
    if (found.bytes > maxBytesFor(kind)) {
      throw new CoreError("invalid", PAGE_WORDS.tooBig(found.bytes));
    }
    const list = this.records(bot.id);
    const existing = list.find((r) => r.path === found.rel);
    const live: LiveFile = {
      workspace: bot.workspacePath,
      rel: found.rel,
      full: found.full,
      bytes: found.bytes,
      mtimeMs: found.mtimeMs,
    };
    if (existing)
      return this.readable(input.path, () =>
        this.shareAgain(existing, live, title, summary, input),
      );

    if (list.length >= this.limits.pagesPerBot) {
      throw new CoreError("invalid", PAGE_WORDS.tooMany);
    }
    const html = kind === "html";
    const others = html ? this.files.others(bot.workspacePath, found.rel) : NO_OTHERS;
    const plan = this.plan(bot.id, null, found.bytes + others.bytes);
    if (plan === null) throw new CoreError("invalid", PAGE_WORDS.tooManyBytes);
    const now = this.runtime.clock.now();
    const pageId = newId(now);
    const ext = extensionOf(fileName);
    const copy = this.readable(input.path, () =>
      this.files.saveVersion(bot.id, pageId, 1, ext, live, html),
    );
    const record: PageRecord = {
      id: pageId,
      itemId: "",
      botId: bot.id,
      groupId: input.run?.groupId ?? null,
      path: found.rel,
      fileName,
      kind,
      ext,
      title,
      summary,
      status: "shared",
      seen: { bytes: found.bytes, mtimeMs: found.mtimeMs },
      versions: [{ version: 1, createdAt: iso(now), bytes: copy.bytes, sha256: copy.sha256 }],
      ...(html ? { othersSeen: copy.others.signature } : {}),
      ...(copy.others.bytes > 0 ? { otherBytes: { "1": copy.others.bytes } } : {}),
      createdAt: iso(now),
    };
    const { store, hub, orchestrator } = this.runtime;
    const item = makeItem(
      "page",
      {
        botId: bot.id,
        runId: input.run?.id ?? null,
        sessionId: input.sessionId,
        groupId: record.groupId,
      },
      this.fields(record),
      orchestrator.itemTime(bot.id, true),
    );
    record.itemId = item.id;
    list.push(record);
    this.owner.set(record.id, bot.id);
    this.prune(bot.id, plan);
    this.save(bot.id);
    hub.commit((emit) => {
      store.items.insert(item);
      emit({ type: "item.added", item });
    });
    this.runtime.log.info("pages.shared", { botId: bot.id, kind, bytes: copy.bytes });
    return { page: item, created: true, changed: true };
  }

  /** Runs a step that reads the bot's file; a file that went meanwhile is `not_found`. */
  private readable<T>(path: string, step: () => T): T {
    try {
      return step();
    } catch (error) {
      if (error instanceof CoreError) throw error;
      this.runtime.log.info("pages.read_failed", { message: String(error) });
      throw new CoreError("not_found", PAGE_WORDS.missing(path));
    }
  }

  private shareAgain(
    record: PageRecord,
    live: LiveFile,
    title: string,
    summary: string,
    input: ShareInput,
  ): ShareResult {
    record.title = title;
    record.summary = summary;
    const changed = this.saveIfChanged(record, live, true);
    if (changed === "full") throw new CoreError("invalid", PAGE_WORDS.tooManyBytes);
    if (!changed) {
      record.status = statusFor(record.versions);
      record.seen = { bytes: live.bytes, mtimeMs: live.mtimeMs };
    }
    // A chat cleared since the first share took the card with it: a new card shows the page.
    const { store, hub, orchestrator } = this.runtime;
    if (store.items.get(record.itemId)?.kind !== "page") {
      const item = makeItem(
        "page",
        {
          botId: record.botId,
          runId: input.run?.id ?? null,
          sessionId: input.sessionId,
          groupId: input.run?.groupId ?? null,
        },
        this.fields(record),
        orchestrator.itemTime(record.botId, true),
      );
      record.itemId = item.id;
      record.groupId = input.run?.groupId ?? null;
      this.save(record.botId);
      hub.commit((emit) => {
        store.items.insert(item);
        emit({ type: "item.added", item });
      });
      return { page: item, created: false, changed: changed === true };
    }
    this.save(record.botId);
    const page = this.updateItem(record);
    return { page, created: false, changed: changed === true };
  }

  // ---- after a run ----

  /**
   * Looks at each shared page of the bot. A file whose size or change time moved and whose
   * SHA-256 differs from the newest version gets a new version; a file that is gone marks the
   * card missing.
   */
  checkBot(botId: string): void {
    if (!this.runtime.store.bots.get(botId)) return;
    let dirty = false;
    for (const record of this.records(botId)) {
      try {
        if (this.checkOne(record)) dirty = true;
      } catch (error) {
        this.runtime.log.warn("pages.check_failed", { pageId: record.id, message: String(error) });
      }
    }
    if (dirty) this.save(botId);
  }

  /** True when the record changed. */
  private checkOne(record: PageRecord): boolean {
    const live = this.liveFile(record);
    if (!live) {
      if (record.status === "missing") return false;
      record.status = "missing";
      record.seen = null;
      this.updateItem(record);
      return true;
    }
    const same =
      record.seen !== null &&
      record.seen.bytes === live.bytes &&
      record.seen.mtimeMs === live.mtimeMs;
    if (same && record.status !== "missing") return false;
    if (live.bytes > maxBytesFor(record.kind)) {
      // Too big to keep: the card stays on the newest version it has.
      this.runtime.log.info("pages.version_too_big", { pageId: record.id, bytes: live.bytes });
      record.seen = { bytes: live.bytes, mtimeMs: live.mtimeMs };
      return true;
    }
    const changed = this.saveIfChanged(record, live, false);
    if (changed === "full") {
      this.runtime.log.warn("pages.bot_full", { botId: record.botId, pageId: record.id });
      return false;
    }
    if (!changed) {
      record.seen = { bytes: live.bytes, mtimeMs: live.mtimeMs };
      const status = statusFor(record.versions);
      if (record.status !== status) {
        record.status = status;
        this.updateItem(record);
      }
      return true;
    }
    this.updateItem(record);
    return true;
  }

  /**
   * Saves the live file as the next version when its SHA-256 differs from the newest. "full"
   * when it would pass the bot's cap even after the oldest versions go.
   *
   * `shared`: the bot shared the page again. Then a change in an HTML page's other files
   * (a script, a style sheet, a picture) is a new version too. At a run's end only the page
   * itself counts: the other files are whatever sits in the page's folder, and a bot that
   * writes notes there would otherwise make a version at every run.
   */
  private saveIfChanged(record: PageRecord, live: LiveFile, shared: boolean): boolean | "full" {
    const html = record.kind === "html";
    const others = this.othersOf(record, live);
    const sha = this.files.sha256(live);
    const othersSame = !shared || others.signature === (record.othersSeen ?? "");
    if (sha === newest(record).sha256 && othersSame) return false;
    const plan = this.plan(record.botId, record, live.bytes + others.bytes);
    if (plan === null) return "full";
    const next = newest(record).version + 1;
    const copy = this.files.saveVersion(record.botId, record.id, next, record.ext, live, html);
    if (html) record.othersSeen = copy.others.signature;
    if (copy.others.bytes > 0) {
      record.otherBytes = { ...record.otherBytes, [String(next)]: copy.others.bytes };
    }
    record.versions.push({
      version: next,
      createdAt: iso(this.runtime.clock.now()),
      bytes: copy.bytes,
      sha256: copy.sha256,
    });
    record.status = "updated";
    record.seen = { bytes: live.bytes, mtimeMs: live.mtimeMs };
    this.prune(record.botId, plan);
    this.runtime.log.info("pages.version_saved", { pageId: record.id, version: next });
    return true;
  }

  /** What an HTML page would take with it right now. Nothing for the other kinds. */
  private othersOf(record: PageRecord, live: LiveFile): PageOthers {
    return record.kind === "html" ? this.files.others(live.workspace, live.rel) : NO_OTHERS;
  }

  /** The bytes one version holds: its copy and the other files kept with it. */
  private bytesOf(record: PageRecord, version: PageVersion): number {
    const extra = record.otherBytes?.[String(version.version)];
    return version.bytes + (typeof extra === "number" && extra > 0 ? extra : 0);
  }

  // ---- the caps ----

  /**
   * Which versions go to make room for `adding` bytes on `record` (null: a new page), so each
   * page keeps at most 20 versions and the bot at most 200 MB. The newest version of each page
   * never goes; after a new version, the one before it may. null when that is not enough.
   */
  private plan(
    botId: string,
    record: PageRecord | null,
    adding: number,
  ): Array<{ record: PageRecord; version: PageVersion }> | null {
    const drop: Array<{ record: PageRecord; version: PageVersion }> = [];
    const kept = new Map<PageRecord, PageVersion[]>();
    for (const r of this.records(botId)) kept.set(r, [...r.versions]);
    if (record) {
      // The new version becomes the newest; the oldest beyond the per-page cap go.
      const versions = kept.get(record) ?? [];
      while (versions.length + 1 > this.limits.versionsPerPage) {
        const old = versions.shift();
        if (old) drop.push({ record, version: old });
      }
    }
    let total = adding;
    for (const [r, versions] of kept) for (const v of versions) total += this.bytesOf(r, v);
    if (total > this.limits.botBytes) {
      // Every version that is not the newest of its page may go, oldest first. With a new
      // version coming, the current newest of `record` may go too.
      const candidates: Array<{ record: PageRecord; version: PageVersion }> = [];
      for (const [r, versions] of kept) {
        const keepLast = r === record ? 0 : 1;
        for (const v of versions.slice(0, versions.length - keepLast)) {
          candidates.push({ record: r, version: v });
        }
      }
      candidates.sort((a, b) => a.version.createdAt.localeCompare(b.version.createdAt));
      for (const c of candidates) {
        if (total <= this.limits.botBytes) break;
        drop.push(c);
        total -= this.bytesOf(c.record, c.version);
      }
      if (total > this.limits.botBytes) return null;
    }
    return drop;
  }

  private prune(botId: string, drop: Array<{ record: PageRecord; version: PageVersion }>): void {
    for (const { record, version } of drop) {
      record.versions = record.versions.filter((v) => v !== version);
      if (record.otherBytes) delete record.otherBytes[String(version.version)];
      try {
        this.files.deleteVersion(botId, record.id, version.version, record.ext);
      } catch (error) {
        this.runtime.log.warn("pages.delete_failed", { pageId: record.id, message: String(error) });
      }
    }
  }

  // ---- items and storage ----

  private fields(record: PageRecord): Omit<PageItem, keyof ItemBase | "kind"> {
    const last = newest(record);
    return {
      pageId: record.id,
      title: record.title,
      summary: record.summary,
      pageKind: record.kind,
      fileName: record.fileName,
      path: record.path,
      version: last.version,
      bytes: last.bytes,
      status: record.status,
    };
  }

  /** The card as the store has it, or one made from the record when the chat was cleared. */
  private itemOf(record: PageRecord): PageItem {
    const stored = this.runtime.store.items.get(record.itemId);
    if (stored?.kind === "page") return stored;
    const at = record.createdAt;
    return {
      id: record.itemId || record.id,
      botId: record.botId,
      runId: null,
      sessionId: null,
      createdAt: at,
      updatedAt: at,
      fromHelper: false,
      ...(record.groupId ? { groupId: record.groupId } : {}),
      kind: "page",
      ...this.fields(record),
    };
  }

  /** Puts the record's state on its card and tells the app. */
  private updateItem(record: PageRecord): PageItem {
    const { store, hub, clock } = this.runtime;
    const stored = store.items.get(record.itemId);
    if (stored?.kind !== "page") return this.itemOf(record);
    const updated: PageItem = { ...stored, ...this.fields(record), updatedAt: iso(clock.now()) };
    hub.commit((emit) => {
      store.items.update(updated);
      emit({ type: "item.updated", item: updated });
    });
    return updated;
  }

  private save(botId: string): void {
    try {
      this.files.save(botId, this.records(botId));
    } catch (error) {
      this.runtime.log.error("pages.save_failed", { botId, message: String(error) });
      throw new CoreError("internal", "Could not save the page. Try again.");
    }
  }

  private removeBot(botId: string): void {
    for (const record of this.byBot.get(botId) ?? []) this.owner.delete(record.id);
    this.byBot.delete(botId);
    try {
      this.files.removeBot(botId);
    } catch (error) {
      this.runtime.log.warn("pages.remove_bot_failed", { botId, message: String(error) });
    }
  }
}

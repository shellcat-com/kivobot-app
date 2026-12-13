import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { type Bot, LIMITS, type MemoryScope, type Settings } from "@kivobot/contracts";
import { CoreError, notFound } from "../errors";
import type { EventHub } from "../events";
import type { Clock, CoreStore, Logger } from "../ports";
import {
  botHomePath,
  botMemoryPath,
  type MemoryChange,
  starterMemory,
  userMemoryPath,
} from "../prompt";
import type { ContextProvider } from "../runs";

// The memory files of master plan 4.8: each bot's MEMORY.md in its home folder, and USER.md
// in the data folder. The prompt reads them through `fileMemorySource` and caps each at
// 8,000 characters. This service writes them, emits `memory.updated`, and records changes
// made outside a bot's session so its next turn's context block can mention them.

/** The largest memory file a write may leave, in characters (`LIMITS.memoryContent`). */
export const MEMORY_WRITE_LIMIT = LIMITS.memoryContent;

/** Who wrote a memory file. */
export type MemoryWriter = { kind: "user" } | { kind: "bot"; botId: string };

export interface MemoryFile {
  content: string;
  path: string;
  /** null when the file does not exist yet. */
  updatedAt: string | null;
}

export interface MemoryServiceDeps {
  dataDir: string;
  store: CoreStore;
  hub: EventHub;
  clock: Clock;
  settings: () => Settings;
  log?: Logger;
}

/** The meta key that holds changes not yet told to each bot: `{ [botId]: MemoryChange[] }`. */
export const MEMORY_CHANGES_KEY = "memory.changes";
const BY_USER = "the user, in the Memory tab";
const BY_SETTINGS = "the user, in Settings";

/** A memory write the bot asked for that cannot be done, with a message it can act on. */
export class MemoryLimitError extends CoreError {
  constructor(
    readonly length: number,
    readonly limit: number,
  ) {
    super(
      "invalid",
      `That would make the file ${length.toLocaleString("en-US")} characters long. The limit is ${limit.toLocaleString("en-US")}. Shorten it: keep what lasts, drop old work log entries, then write again with mode "replace".`,
    );
    this.name = "MemoryLimitError";
  }
}

export class MemoryService {
  constructor(private readonly deps: MemoryServiceDeps) {}

  /** The file's absolute path. */
  path(scope: MemoryScope, botId: string | null): string {
    if (scope === "user") return userMemoryPath(this.deps.dataDir);
    return botMemoryPath(this.deps.dataDir, this.requireBot(botId).id);
  }

  /** `memory.get` and `memory_read`. A missing file reads as empty. */
  get(scope: MemoryScope, botId: string | null): MemoryFile {
    const path = this.path(scope, botId);
    try {
      const content = readFileSync(path, "utf8");
      return { content, path, updatedAt: new Date(statSync(path).mtimeMs).toISOString() };
    } catch {
      return { content: "", path, updatedAt: null };
    }
  }

  /**
   * Replaces a file (`memory.set`, `memory_write` with mode replace). Over the limit it
   * throws `MemoryLimitError` and changes nothing.
   */
  set(
    scope: MemoryScope,
    botId: string | null,
    content: string,
    by: MemoryWriter,
  ): { updatedAt: string; length: number } {
    return this.write(scope, botId, content, by);
  }

  /** Adds text at the end of a file, on a new line (`memory_write` with mode append). */
  append(
    scope: MemoryScope,
    botId: string | null,
    text: string,
    by: MemoryWriter,
  ): { updatedAt: string; length: number } {
    const current = this.get(scope, botId).content;
    const joined =
      current.length === 0 ? text : `${current.replace(/\n*$/, "")}\n${text.replace(/^\n+/, "")}`;
    return this.write(scope, botId, joined.endsWith("\n") ? joined : `${joined}\n`, by);
  }

  /**
   * The starter files: USER.md, and each bot's home folder with MEMORY.md. A file that exists
   * is left alone.
   */
  ensureStarterFiles(): void {
    const userPath = userMemoryPath(this.deps.dataDir);
    if (!exists(userPath)) atomicWrite(userPath, starterUserMemory(this.deps.settings()));
    for (const bot of this.deps.store.bots.list()) this.ensureBotFiles(bot);
  }

  /**
   * Writes the user's name into USER.md when Settings or the first run changes it. Only the
   * first "Name:" line changes, and only when it is empty or still holds the previous name,
   * so a line the user or a bot rewrote is kept. Bots hear about a changed name on their
   * next turn. A first name is not a change: no bot has read the file without it.
   */
  setUserName(previous: string, next: string): void {
    const name = next.trim();
    const before = previous.trim();
    if (name === before) return;
    const path = userMemoryPath(this.deps.dataDir);
    const current = this.get("user", null);
    let content: string;
    if (current.updatedAt === null) {
      content = starterUserMemory({ userName: name, timeZone: this.deps.settings().timeZone });
    } else {
      const line = /^Name:[ \t]*(.*)$/m.exec(current.content);
      if (!line) return;
      const value = (line[1] ?? "").trim();
      if (value !== "" && value !== before) return;
      content = `${current.content.slice(0, line.index)}Name: ${name}${current.content.slice(line.index + line[0].length)}`;
      if (content.length > MEMORY_WRITE_LIMIT) return;
    }
    atomicWrite(path, content);
    this.deps.hub.commit((emit) => {
      if (before !== "") {
        const all = this.pending();
        for (const bot of this.deps.store.bots.list()) {
          const list = (all[bot.id] ?? []).filter((c) => c.scope !== "user");
          list.push({ scope: "user", by: BY_SETTINGS });
          all[bot.id] = list;
        }
        this.savePending(all);
      }
      emit({ type: "memory.updated", scope: "user", botId: null });
    });
  }

  /** A bot's home folder, its MEMORY.md, and its workspace folder. */
  ensureBotFiles(bot: Bot): void {
    mkdirSync(botHomePath(this.deps.dataDir, bot.id), { recursive: true });
    const path = botMemoryPath(this.deps.dataDir, bot.id);
    if (!exists(path)) atomicWrite(path, starterMemory(bot));
    try {
      mkdirSync(bot.workspacePath, { recursive: true });
    } catch (error) {
      this.deps.log?.warn("memory.workspace_failed", { botId: bot.id, message: String(error) });
    }
  }

  /** The changes made outside this bot's session since its last turn. Reading them clears them. */
  takeChanges(botId: string): MemoryChange[] {
    const all = this.pending();
    const mine = all[botId];
    if (!mine || mine.length === 0) return [];
    delete all[botId];
    this.savePending(all);
    return mine;
  }

  /** For `Orchestrator.addContextProvider`: tells each turn about memory changes. */
  readonly contextProvider: ContextProvider = (run) => {
    if (run.parentRunId !== null) return null;
    const memoryChanges = this.takeChanges(run.botId);
    return memoryChanges.length > 0 ? { memoryChanges } : null;
  };

  private write(
    scope: MemoryScope,
    botId: string | null,
    content: string,
    by: MemoryWriter,
  ): { updatedAt: string; length: number } {
    if (content.length > MEMORY_WRITE_LIMIT) {
      throw new MemoryLimitError(content.length, MEMORY_WRITE_LIMIT);
    }
    const owner = scope === "bot" ? this.requireBot(botId) : null;
    const writer = by.kind === "bot" ? this.requireBot(by.botId) : null;
    if (owner && writer && owner.id !== writer.id) {
      throw new CoreError("invalid", "A bot can write only its own memory file and USER.md.");
    }
    const path = this.path(scope, owner?.id ?? null);
    atomicWrite(path, content);
    const updatedAt = new Date(this.mtime(path)).toISOString();

    // Who must hear about it on their next turn: the bot whose file the user edited, or every
    // bot except the writer for USER.md. A bot writing its own file already knows.
    const told =
      scope === "bot"
        ? by.kind === "user" && owner
          ? [owner.id]
          : []
        : this.deps.store.bots
            .list()
            .map((b) => b.id)
            .filter((id) => id !== writer?.id);
    const change: MemoryChange = { scope, by: writer ? writer.name : BY_USER };
    this.deps.hub.commit((emit) => {
      if (told.length > 0) {
        const all = this.pending();
        for (const id of told) {
          const list = (all[id] ?? []).filter((c) => c.scope !== scope);
          list.push(change);
          all[id] = list;
        }
        this.savePending(all);
      }
      emit({ type: "memory.updated", scope, botId: owner?.id ?? null });
    });
    return { updatedAt, length: content.length };
  }

  private mtime(path: string): number {
    try {
      return statSync(path).mtimeMs;
    } catch {
      return this.deps.clock.now();
    }
  }

  private requireBot(botId: string | null): Bot {
    const bot = botId ? this.deps.store.bots.get(botId) : null;
    if (!bot) throw notFound("That bot");
    return bot;
  }

  private pending(): Record<string, MemoryChange[]> {
    const raw = this.deps.store.meta.get(MEMORY_CHANGES_KEY);
    if (!raw) return {};
    try {
      const parsed = JSON.parse(raw) as unknown;
      return parsed && typeof parsed === "object" ? (parsed as Record<string, MemoryChange[]>) : {};
    } catch {
      return {};
    }
  }

  private savePending(all: Record<string, MemoryChange[]>): void {
    const known = new Set(this.deps.store.bots.list().map((b) => b.id));
    for (const id of Object.keys(all)) if (!known.has(id)) delete all[id];
    if (Object.keys(all).length === 0) this.deps.store.meta.delete(MEMORY_CHANGES_KEY);
    else this.deps.store.meta.set(MEMORY_CHANGES_KEY, JSON.stringify(all));
  }
}

/** A new USER.md: facts every bot shares (master plan 4.8). */
export function starterUserMemory(settings: Pick<Settings, "userName" | "timeZone">): string {
  const name = settings.userName.trim();
  return `# About the user\n\nName: ${name}\nTime zone: ${settings.timeZone}\n\n# Preferences\n`;
}

function exists(path: string): boolean {
  try {
    statSync(path);
    return true;
  } catch {
    return false;
  }
}

/** Writes through a temporary file and a rename, so a reader never sees half a file. */
function atomicWrite(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(temp, content, { mode: 0o600 });
  renameSync(temp, path);
}

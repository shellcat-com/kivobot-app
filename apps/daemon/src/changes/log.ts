import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  type Bot,
  type Change,
  type ChangeKind,
  type Connection,
  type MemoryScope,
  type Routine,
  type RpcParams,
  UNDO_LIMITS,
} from "@kivobot/contracts";
import type { Runtime } from "@kivobot/core";
import { CoreError } from "@kivobot/core/errors";
import { newId } from "@kivobot/core/ids";
import { MemoryService } from "@kivobot/core/memory";
import { routinesOf } from "@kivobot/core/scheduler";

// Undo for KivoBot actions (M2, T39): a bot's settings, a memory file, a routine made, changed,
// or deleted, and a provider removed. Each one gets a 10-second Undo notice on every page and a
// line in Settings → Data → Recent changes for 7 days. Undo puts back what was there before,
// and is refused when the same thing changed again since, so a newer change is never lost.
// Kept in `<data>/changes.json`.

/**
 * The bot fields a settings change may touch. Pin and hide are roster order, not settings.
 * The model, effort, and the picker's remembered choice are left out: the model picker sets
 * them from the message box many times a day, and picking again is their undo.
 */
export const BOT_FIELDS = [
  "name",
  "avatar",
  "job",
  "instructions",
  "canAskTeam",
  "allowedAppIds",
  "helpersAllowed",
  "helperConnectionIds",
  "permissionMode",
  "workspacePath",
  "loadProjectInstructions",
] as const;
export type BotField = (typeof BOT_FIELDS)[number];
type BotFields = Partial<Pick<Bot, BotField>>;

type RoutineFields = Pick<
  Routine,
  "name" | "instruction" | "schedule" | "missedPolicy" | "enabled"
>;

/** What is kept to undo each kind. */
export type ChangeData =
  | { kind: "bot_settings"; before: BotFields; after: BotFields }
  | {
      kind: "memory";
      scope: MemoryScope;
      before: string | null;
      after: string;
    }
  | { kind: "routine_created"; routineId: string; after: RoutineFields }
  | { kind: "routine_changed"; routineId: string; before: RoutineFields; after: RoutineFields }
  | { kind: "routine_deleted"; routine: Routine }
  | { kind: "connection_removed"; connection: Connection };

export interface ChangeRecord {
  id: string;
  botId: string | null;
  title: string;
  createdAt: string;
  undoneAt: string | null;
  data: ChangeData;
}

const MAX_KEPT = 500;
const DAY_MS = 24 * 60 * 60 * 1000;

/** How a removed provider comes back. The daemon passes its connections service. */
export interface ProviderPort {
  add(id: string): Promise<Connection>;
  update(
    id: string,
    patch: { enabled?: boolean; displayName?: string | null; binaryPathOverride?: string | null },
  ): Promise<Connection> | Connection;
}

export class ChangeLog {
  private records: ChangeRecord[] | null = null;
  private readonly file: string;

  constructor(
    private readonly runtime: Runtime,
    private readonly dataDir: string,
    private readonly providers: () => ProviderPort | null = () => null,
  ) {
    this.file = join(dataDir, "changes.json");
  }

  // ---- recording ----

  /** Stores a change and tells every page, which offers Undo for 10 seconds. */
  record(kind: ChangeKind, botId: string | null, title: string, data: ChangeData): Change {
    const now = this.runtime.clock.now();
    const record: ChangeRecord = {
      id: newId(now),
      botId,
      title,
      createdAt: new Date(now).toISOString(),
      undoneAt: null,
      data,
    };
    if (data.kind !== kind) throw new Error("change kind mismatch");
    const list = this.list();
    list.push(record);
    this.trim(list);
    this.save();
    const change = this.toChange(record);
    try {
      this.runtime.hub.live({ type: "change.recorded", change });
    } catch (error) {
      this.runtime.log.warn("changes.announce_failed", { message: String(error) });
    }
    return change;
  }

  /** The changes of the last 7 days, newest first. */
  recent(): Change[] {
    const list = this.list();
    this.trim(list);
    return [...list].reverse().map((r) => this.toChange(r));
  }

  // ---- undoing ----

  async undo(id: string): Promise<Change> {
    const record = this.list().find((r) => r.id === id);
    if (!record) throw new CoreError("not_found", "That change is no longer kept.");
    if (record.undoneAt !== null) throw new CoreError("conflict", "This was undone already.");
    const blocked = this.blocked(record);
    if (blocked !== null) throw new CoreError("conflict", blocked);
    await this.apply(record);
    record.undoneAt = new Date(this.runtime.clock.now()).toISOString();
    this.save();
    this.runtime.log.info("changes.undone", { kind: record.data.kind });
    return this.toChange(record);
  }

  /** Why the change cannot be taken back now, or null when it can. */
  private blocked(record: ChangeRecord): string | null {
    const { store } = this.runtime;
    const data = record.data;
    const again = "This was changed again since. Undo the newer change first.";
    switch (data.kind) {
      case "bot_settings": {
        const bot = store.bots.get(record.botId ?? "");
        if (!bot) return "The bot was deleted.";
        return same(pick(bot, Object.keys(data.after) as BotField[]), data.after) ? null : again;
      }
      case "memory": {
        if (data.scope === "bot" && !store.bots.get(record.botId ?? ""))
          return "The bot was deleted.";
        return this.memory().get(data.scope, record.botId).content === data.after ? null : again;
      }
      case "routine_created": {
        const routine = store.routines.get(data.routineId);
        if (!routine) return "The routine was deleted already.";
        return same(routineFields(routine), data.after) ? null : again;
      }
      case "routine_changed": {
        const routine = store.routines.get(data.routineId);
        if (!routine) return "The routine was deleted since.";
        return same(routineFields(routine), data.after) ? null : again;
      }
      case "routine_deleted":
        return store.bots.get(data.routine.botId) ? null : "The bot was deleted.";
      case "connection_removed":
        if (store.connections.get(data.connection.id)) return "The provider was added again since.";
        return this.providers() ? null : "Providers are not available.";
    }
  }

  private async apply(record: ChangeRecord): Promise<void> {
    const { runtime } = this;
    const data = record.data;
    switch (data.kind) {
      case "bot_settings": {
        const id = record.botId ?? "";
        runtime.bots.update({ id, ...(data.before as Omit<RpcParams<"bots.update">, "id">) });
        if (data.before.workspacePath !== undefined)
          mkdirSync(data.before.workspacePath, { recursive: true });
        return;
      }
      case "memory": {
        const memory = this.memory();
        if (data.before !== null) {
          memory.set(data.scope, record.botId, data.before, { kind: "user" });
          return;
        }
        // The first edit made the file: undo removes it, so the bot starts from no file again.
        rmSync(memory.path(data.scope, record.botId), { force: true });
        this.runtime.hub.commit((emit) =>
          emit({ type: "memory.updated", scope: data.scope, botId: record.botId }),
        );
        return;
      }
      case "routine_created":
        routinesOf(runtime).service.delete(data.routineId);
        return;
      case "routine_changed":
        routinesOf(runtime).service.update(data.routineId, data.before);
        return;
      case "routine_deleted":
        routinesOf(runtime).service.create(data.routine.botId, routineFields(data.routine));
        return;
      case "connection_removed": {
        const providers = this.providers();
        if (!providers) throw new CoreError("not_implemented", "Providers are not available.");
        const { connection } = data;
        await providers.add(connection.id);
        await providers.update(connection.id, {
          enabled: connection.enabled,
          displayName: connection.displayName,
          binaryPathOverride: connection.binaryPathOverride,
        });
        return;
      }
    }
  }

  // ---- storage ----

  private toChange(record: ChangeRecord): Change {
    const blocked = record.undoneAt === null ? this.blocked(record) : null;
    return {
      id: record.id,
      kind: record.data.kind,
      botId: record.botId,
      title: record.title,
      createdAt: record.createdAt,
      noticeUntil: new Date(Date.parse(record.createdAt) + UNDO_LIMITS.undoNoticeMs).toISOString(),
      canUndo: record.undoneAt === null && blocked === null,
      blocked,
      undoneAt: record.undoneAt,
    };
  }

  private memory(): MemoryService {
    const { runtime } = this;
    return new MemoryService({
      dataDir: this.dataDir,
      store: runtime.store,
      hub: runtime.hub,
      clock: runtime.clock,
      settings: () => runtime.settings(),
      log: runtime.log,
    });
  }

  /** Reads the current memory file, for the RPC wrapper's "before". null when there is none. */
  memoryNow(scope: MemoryScope, botId: string | null): string | null {
    const file = this.memory().get(scope, botId);
    return file.updatedAt === null ? null : file.content;
  }

  private list(): ChangeRecord[] {
    if (this.records) return this.records;
    try {
      this.records = existsSync(this.file)
        ? (JSON.parse(readFileSync(this.file, "utf8")) as ChangeRecord[])
        : [];
    } catch (error) {
      this.runtime.log.warn("changes.load_failed", { message: String(error) });
      this.records = [];
    }
    return this.records;
  }

  private trim(list: ChangeRecord[]): void {
    const cut = this.runtime.clock.now() - UNDO_LIMITS.changesDays * DAY_MS;
    const keep = list.filter((r) => Date.parse(r.createdAt) >= cut).slice(-MAX_KEPT);
    if (keep.length !== list.length) {
      list.splice(0, list.length, ...keep);
      this.save();
    }
  }

  private save(): void {
    try {
      mkdirSync(dirname(this.file), { recursive: true });
      // It holds the user's memory text: only the user may read it.
      writeFileSync(`${this.file}.tmp`, JSON.stringify(this.list()), { mode: 0o600 });
      chmodSync(`${this.file}.tmp`, 0o600);
      renameSync(`${this.file}.tmp`, this.file);
    } catch (error) {
      this.runtime.log.warn("changes.save_failed", { message: String(error) });
    }
  }
}

export function pick(bot: Bot, fields: readonly BotField[]): BotFields {
  const out: Record<string, unknown> = {};
  for (const field of fields) out[field] = bot[field];
  return out as BotFields;
}

export function routineFields(routine: Routine): RoutineFields {
  return {
    name: routine.name,
    instruction: routine.instruction,
    schedule: routine.schedule,
    missedPolicy: routine.missedPolicy,
    enabled: routine.enabled,
  };
}

/** Deep equality for the plain JSON values a change keeps. */
export function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(sorted(a)) === JSON.stringify(sorted(b));
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : 1))
        .map(([k, v]) => [k, sorted(v)]),
    );
  }
  return value;
}

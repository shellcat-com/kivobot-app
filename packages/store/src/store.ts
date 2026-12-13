import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import type { CoreStore } from "@kivobot/core/ports";
import { openDatabase } from "./db";
import { type MigrateResult, migrate } from "./migrate";
import { appConnectionsRepo } from "./repos/app-connections";
import { appToolLevelsRepo } from "./repos/app-tool-levels";
import { approvalsRepo } from "./repos/approvals";
import { auditLogRepo } from "./repos/audit-log";
import { botsRepo } from "./repos/bots";
import { connectionsRepo } from "./repos/connections";
import { engineProcessesRepo } from "./repos/engine-processes";
import { eventsRepo } from "./repos/events";
import { groupsRepo } from "./repos/groups";
import { itemsRepo } from "./repos/items";
import { metaRepo } from "./repos/meta";
import { permissionRulesRepo } from "./repos/permission-rules";
import { questionsRepo } from "./repos/questions";
import { routineRunsRepo } from "./repos/routine-runs";
import { routinesRepo } from "./repos/routines";
import { runsRepo } from "./repos/runs";
import { sessionsRepo } from "./repos/sessions";
import { settingsRepo } from "./repos/settings";
import { shareGrantsRepo } from "./repos/share-grants";
import { teamMessagesRepo } from "./repos/team-messages";
import { workflowRunsRepo } from "./repos/workflow-runs";
import { workflowsRepo } from "./repos/workflows";
import { type SearchIndex, searchIndex } from "./search";

export const DATABASE_FILE = "kivobot.db";

export interface Store extends CoreStore {
  /** The database file, or ":memory:". */
  path: string;
  migration: MigrateResult;
  /** Full-text search over chat items, and the History list (T38). */
  search: SearchIndex;
  /** Bytes on disk, or null for an in-memory database. */
  sizeBytes(): number | null;
  /** Runs SQLite's integrity check. */
  integrityOk(): boolean;
  close(): void;
}

export interface OpenStoreOptions {
  /** The data folder. The database is `kivobot.db` inside it. */
  dataDir?: string;
  /** A file path, or ":memory:". Overrides `dataDir`. */
  path?: string;
  /** A migrations folder other than the package's own. For tests. */
  migrationsDir?: string;
}

/** Opens the database, runs pending migrations, and returns one repository per table. */
export function openStore(options: OpenStoreOptions): Store {
  const path =
    options.path ?? (options.dataDir ? join(options.dataDir, DATABASE_FILE) : ":memory:");
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const { sqlite, db } = openDatabase(path);
  let migration: MigrateResult;
  try {
    migration = migrate(sqlite, {
      file: path === ":memory:" ? null : path,
      dir: options.migrationsDir,
    });
  } catch (error) {
    sqlite.close();
    throw error;
  }

  let search: SearchIndex;
  try {
    search = searchIndex(sqlite);
  } catch (error) {
    sqlite.close();
    throw error;
  }

  let depth = 0;
  function tx<T>(fn: () => T): T {
    const savepoint = `sp${depth}`;
    sqlite.run(depth === 0 ? "BEGIN IMMEDIATE" : `SAVEPOINT ${savepoint}`);
    depth++;
    try {
      const result = fn();
      depth--;
      sqlite.run(depth === 0 ? "COMMIT" : `RELEASE ${savepoint}`);
      return result;
    } catch (error) {
      depth--;
      sqlite.run(depth === 0 ? "ROLLBACK" : `ROLLBACK TO ${savepoint}`);
      if (depth > 0) sqlite.run(`RELEASE ${savepoint}`);
      throw error;
    }
  }

  return {
    path,
    migration,
    search,
    meta: metaRepo(db),
    settings: settingsRepo(db),
    connections: connectionsRepo(db),
    bots: botsRepo(db),
    sessions: sessionsRepo(db),
    items: itemsRepo(db),
    runs: runsRepo(db),
    approvals: approvalsRepo(db),
    questions: questionsRepo(db),
    permissionRules: permissionRulesRepo(db),
    routines: routinesRepo(db),
    routineRuns: routineRunsRepo(db),
    teamMessages: teamMessagesRepo(db),
    events: eventsRepo(db, sqlite),
    engineProcesses: engineProcessesRepo(db),
    auditLog: auditLogRepo(db),
    appConnections: appConnectionsRepo(db),
    appToolLevels: appToolLevelsRepo(db),
    shareGrants: shareGrantsRepo(db),
    groups: groupsRepo(db),
    workflows: workflowsRepo(db),
    workflowRuns: workflowRunsRepo(db),
    tx,
    sizeBytes() {
      if (path === ":memory:") return null;
      const row = sqlite
        .query("SELECT page_count * page_size AS size FROM pragma_page_count(), pragma_page_size()")
        .get() as { size: number } | null;
      return row?.size ?? null;
    },
    integrityOk() {
      const row = sqlite.query("PRAGMA integrity_check").get() as { integrity_check: string };
      return row.integrity_check === "ok";
    },
    close() {
      sqlite.close();
    },
  };
}

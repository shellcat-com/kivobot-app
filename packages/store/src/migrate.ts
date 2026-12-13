import type { Database } from "bun:sqlite";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { resourcePath } from "@kivobot/engine-kit/app-bundle";

// Applies the SQL migrations that drizzle-kit wrote, in one transaction (master plan 13).
// Before a migration runs on a database that already has a schema, the file is copied
// to `<file>.bak-<version>`.

/** In the self-contained app the migrations ship in its resources folder (T53). */
export const MIGRATIONS_DIR =
  resourcePath("migrations") ?? join(import.meta.dir, "generated", "migrations");

const VERSION_KEY = "schema_version";

interface JournalEntry {
  idx: number;
  tag: string;
}

/** The database was written by a newer KivoBot. Opening it could lose data, so the store refuses. */
export class SchemaTooNewError extends Error {
  constructor(
    readonly found: number,
    readonly known: number,
  ) {
    super(
      `This data folder was written by a newer KivoBot (database version ${found}; this build knows up to ${known}). Update KivoBot, or set KIVOBOT_DATA_DIR to another folder.`,
    );
    this.name = "SchemaTooNewError";
  }
}

export interface MigrateResult {
  /** The schema version before and after. A version is the number of migrations applied. */
  from: number;
  to: number;
  /** The backup file, when one was made. */
  backup: string | null;
}

export function readJournal(dir: string): JournalEntry[] {
  const journal = JSON.parse(readFileSync(join(dir, "meta", "_journal.json"), "utf8")) as {
    entries: JournalEntry[];
  };
  return [...journal.entries].sort((a, b) => a.idx - b.idx);
}

export function schemaVersion(sqlite: Database): number {
  const table = sqlite
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'meta'")
    .get();
  if (!table) return 0;
  const row = sqlite.query("SELECT value FROM meta WHERE key = ?").get(VERSION_KEY) as {
    value: string;
  } | null;
  return row ? Number(row.value) : 0;
}

export function migrate(
  sqlite: Database,
  options: { file: string | null; dir?: string },
): MigrateResult {
  const dir = options.dir ?? MIGRATIONS_DIR;
  const entries = readJournal(dir);
  const from = schemaVersion(sqlite);
  if (from > entries.length) throw new SchemaTooNewError(from, entries.length);
  const pending = entries.filter((e) => e.idx >= from);
  if (pending.length === 0) return { from, to: from, backup: null };

  let backup: string | null = null;
  if (from > 0 && options.file !== null) {
    backup = `${options.file}.bak-${from}`;
    if (existsSync(backup)) rmSync(backup);
    // VACUUM INTO writes a complete copy, including pages still in the WAL file.
    sqlite.query("VACUUM INTO ?").run(backup);
  }

  const to = from + pending.length;
  sqlite.run("BEGIN IMMEDIATE");
  try {
    for (const entry of pending) {
      const text = readFileSync(join(dir, `${entry.tag}.sql`), "utf8");
      for (const statement of text.split("--> statement-breakpoint")) {
        if (statement.trim().length > 0) sqlite.run(statement);
      }
    }
    sqlite
      .query(
        "INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(VERSION_KEY, String(to));
    sqlite.run("COMMIT");
  } catch (error) {
    sqlite.run("ROLLBACK");
    throw error;
  }
  return { from, to, backup };
}

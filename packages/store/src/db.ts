import { Database } from "bun:sqlite";
import { drizzle } from "drizzle-orm/bun-sqlite";
import * as schema from "./schema";

export type Db = ReturnType<typeof makeDrizzle>;

function makeDrizzle(sqlite: Database) {
  return drizzle({ client: sqlite, schema });
}

/** Opens the SQLite file with WAL and foreign keys on (master plan 6.7). ":memory:" works for tests. */
export function openDatabase(path: string): { sqlite: Database; db: Db } {
  const sqlite = new Database(path, { create: true, readwrite: true });
  sqlite.run("PRAGMA journal_mode = WAL");
  sqlite.run("PRAGMA foreign_keys = ON");
  sqlite.run("PRAGMA busy_timeout = 5000");
  sqlite.run("PRAGMA synchronous = NORMAL");
  return { sqlite, db: makeDrizzle(sqlite) };
}

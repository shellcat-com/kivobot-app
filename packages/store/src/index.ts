// SQLite schema, migrations, and one repository per table (master plan 6.7 and 13).
// The store implements `CoreStore` from `@kivobot/core/ports`.

export {
  MIGRATIONS_DIR,
  type MigrateResult,
  migrate,
  readJournal,
  SchemaTooNewError,
  schemaVersion,
} from "./migrate";
export * as schema from "./schema";
export { DATABASE_FILE, type OpenStoreOptions, openStore, type Store } from "./store";

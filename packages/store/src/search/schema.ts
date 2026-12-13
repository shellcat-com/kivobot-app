// The search index's tables and triggers (T38). An FTS5 table, `items_fts`, holds the words
// of each chat item the main chat shows: the user's and the bots' messages, tool titles,
// approval and question titles, helper titles and results, attached file names, and the title
// and summary of each shared page (T50). Its
// rowid is the item's rowid, and it keeps the item id as a check.
//
// Triggers on `items` keep it current on every insert, update, and delete, deletes made by
// a cascade (a deleted bot) included. Rows written before the index existed are added in the
// background (see index.ts), so the daemon starts at once on a large chat history.
//
// The small columns come first: a search sorts every match by time, and SQLite reads a row
// only as far as the columns it needs, so the sort never reads a long message's text. The
// text is a second copy of what `items` holds (about the size of the chat text again); an
// external-content table would read it from `items`, where the time sits after the JSON.
//
// The index is not part of the drizzle migrations: it is derived data that can be dropped
// and built again at any time. Changing `SEARCH_VERSION` does exactly that at the next start.

/** 3 since T50 added pages. */
export const SEARCH_VERSION = 3;
export const SEARCH_TABLE = "items_fts";
export const SEARCH_META_KEY = "search_index";

/** The item kinds the index holds. */
export const INDEXED_KINDS = [
  "user_message",
  "bot_message",
  "tool_call",
  "helper",
  "approval",
  "question",
  "page",
] as const;

const kinds = INDEXED_KINDS.map((k) => `'${k}'`).join(", ");

/** True for a row of `items` (as `r`) the index holds: shown in the main chat, with words. */
export function indexedWhere(r: string): string {
  return `${r}.kind IN (${kinds}) AND (${r}.from_helper = 0 OR ${r}.kind IN ('approval', 'question'))`;
}

/**
 * Text without the two control characters the excerpts use as match marks, so a message
 * that holds them cannot fake a mark.
 */
function unmarked(expr: string): string {
  return `replace(replace(${expr}, char(1), ''), char(2), '')`;
}

/** The searchable words of a row of `items` (as `r`). */
export function bodyOf(r: string): string {
  return unmarked(`CASE ${r}.kind
    WHEN 'user_message' THEN json_extract(${r}.data, '$.text')
    WHEN 'bot_message' THEN json_extract(${r}.data, '$.text')
    WHEN 'tool_call' THEN json_extract(${r}.data, '$.title')
    WHEN 'helper' THEN coalesce(json_extract(${r}.data, '$.title'), '') || char(10) ||
      coalesce(json_extract(${r}.data, '$.resultPreview'), '')
    WHEN 'approval' THEN (SELECT a.title FROM approvals a
      WHERE a.id = json_extract(${r}.data, '$.approvalId'))
    WHEN 'question' THEN (SELECT group_concat(json_extract(p.value, '$.text'), char(10))
      FROM questions q, json_each(q.questions) p
      WHERE q.id = json_extract(${r}.data, '$.questionId'))
    WHEN 'page' THEN coalesce(json_extract(${r}.data, '$.title'), '') || char(10) ||
      coalesce(json_extract(${r}.data, '$.summary'), '')
  END`);
}

/** The names of the files attached to a row of `items` (as `r`). */
export function filesOf(r: string): string {
  return unmarked(`CASE WHEN ${r}.kind = 'user_message' THEN (
    SELECT group_concat(json_extract(f.value, '$.name'), char(10))
    FROM json_each(${r}.data, '$.attachments') f) END`);
}

function insertFrom(r: string): string {
  return `INSERT INTO ${SEARCH_TABLE} (rowid, ${SEARCH_COLUMNS})
    SELECT ${r}.rowid, ${valuesOf(r)} WHERE ${indexedWhere(r)};`;
}

/** The index's columns, in their order. */
export const SEARCH_COLUMNS = "created_at, bot_id, kind, item_id, body, files";

/** The index's values for a row of `items` (as `r`), in the order of SEARCH_COLUMNS. */
export function valuesOf(r: string): string {
  return `${r}.created_at, ${r}.bot_id, ${r}.kind, ${r}.id, ${bodyOf(r)}, ${filesOf(r)}`;
}

export const SEARCH_DDL: string[] = [
  `CREATE VIRTUAL TABLE IF NOT EXISTS ${SEARCH_TABLE} USING fts5(
    created_at UNINDEXED, bot_id UNINDEXED, kind UNINDEXED, item_id UNINDEXED, body, files,
    tokenize = 'unicode61 remove_diacritics 2',
    prefix = '1 2 3'
  )`,
  `CREATE TRIGGER IF NOT EXISTS items_search_insert AFTER INSERT ON items BEGIN
    DELETE FROM ${SEARCH_TABLE} WHERE rowid = new.rowid;
    ${insertFrom("new")}
  END`,
  // Streaming text is saved about once a second; each save writes the item's words again.
  `CREATE TRIGGER IF NOT EXISTS items_search_update AFTER UPDATE OF kind, data, from_helper
    ON items BEGIN
    DELETE FROM ${SEARCH_TABLE} WHERE rowid = old.rowid;
    ${insertFrom("new")}
  END`,
  `CREATE TRIGGER IF NOT EXISTS items_search_delete AFTER DELETE ON items BEGIN
    DELETE FROM ${SEARCH_TABLE} WHERE rowid = old.rowid;
  END`,
];

export const SEARCH_DROP: string[] = [
  "DROP TRIGGER IF EXISTS items_search_insert",
  "DROP TRIGGER IF EXISTS items_search_update",
  "DROP TRIGGER IF EXISTS items_search_delete",
  `DROP TABLE IF EXISTS ${SEARCH_TABLE}`,
];

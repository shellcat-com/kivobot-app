// Run with Bun while the daemon is stopped: `bun tests/e2e/support/seed-history.ts <dataDir>
// <botName> <count>`. Adds `count` old messages to the bot's chat, one a minute going back
// from 10 days ago, the oldest saying "lighthouse keeper". Then it removes the search index,
// so the database looks like one written before T38 and the next start builds the index.

import { Database } from "bun:sqlite";
import { join } from "node:path";

const [dataDir, botName, countText] = process.argv.slice(2);
if (!dataDir || !botName || !countText) throw new Error("usage: <dataDir> <botName> <count>");
const count = Number(countText);
const db = new Database(join(dataDir, "kivobot.db"));
const bot = db.query("SELECT id FROM bots WHERE name = ?").get(botName) as { id: string } | null;
if (!bot) throw new Error(`no bot named ${botName}`);

const start = Date.now() - 10 * 24 * 60 * 60 * 1000 - count * 60_000;
db.run("BEGIN");
const insert = db.query(
  "INSERT INTO items (id, bot_id, run_id, session_id, kind, data, streaming, from_helper, created_at, updated_at) VALUES (?, ?, NULL, NULL, ?, ?, 0, 0, ?, ?)",
);
for (let n = 0; n < count; n++) {
  const at = start + n * 60_000;
  const mine = n % 2 === 0;
  const text = n === 0 ? "Ask the lighthouse keeper about the fog" : `Old message number ${n}`;
  const data = mine
    ? JSON.stringify({ text, queued: false })
    : JSON.stringify({ text, streaming: false });
  insert.run(
    `01JSEED${String(n).padStart(19, "0")}`,
    bot.id,
    mine ? "user_message" : "bot_message",
    data,
    at,
    at,
  );
}
for (const name of ["items_search_insert", "items_search_update", "items_search_delete"]) {
  db.run(`DROP TRIGGER IF EXISTS ${name}`);
}
db.run("DROP TABLE IF EXISTS items_fts");
db.run("DELETE FROM meta WHERE key = 'search_index'");
db.run("COMMIT");
db.close();

import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { examples } from "@kivobot/contracts/examples";
import { MIGRATIONS_DIR, migrate } from "./migrate";
import { DATABASE_FILE, openStore } from "./store";

// Migration 0004_approval_origin (M2, T46): every card says who asked. Cards stored before it
// get an origin from what they hold: KivoBot's own tools made `tool:` request ids, and the two
// save tools wrote the titles the web read before.

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const bot = examples.bot;

function insertCard(
  sqlite: Database,
  id: string,
  card: { toolKind: string; title: string; canAlwaysAllow: boolean; requestId: string },
): void {
  sqlite.run(
    "INSERT INTO approvals (id, bot_id, run_id, item_id, tool_kind, title, detail, warning, status, can_always_allow, expires_at, decided_at, helper_label, request_id, call_id, decision, created_at) VALUES (?, ?, 'r', 'i', ?, ?, 'd', NULL, 'allowed', ?, NULL, NULL, NULL, ?, NULL, NULL, 1)",
    [id, bot.id, card.toolKind, card.title, card.canAlwaysAllow ? 1 : 0, card.requestId],
  );
}

describe("migration 0004_approval_origin", () => {
  test("gives cards stored before it their origin", () => {
    const dir = mkdtempSync(join(tmpdir(), "kivobot-origin-"));
    dirs.push(dir);
    // A database at version 4 (0000 to 0003), as main had it before T46.
    const before = join(dir, "migrations");
    cpSync(MIGRATIONS_DIR, before, { recursive: true });
    const journalPath = join(before, "meta", "_journal.json");
    const journal = JSON.parse(readFileSync(journalPath, "utf8"));
    journal.entries = journal.entries.slice(0, 4);
    writeFileSync(journalPath, JSON.stringify(journal));
    const sqlite = new Database(join(dir, DATABASE_FILE));
    expect(migrate(sqlite, { file: null, dir: before }).to).toBe(4);
    insertCard(sqlite, "A1", {
      toolKind: "shell",
      title: "Run a command",
      canAlwaysAllow: true,
      requestId: "engine-7",
    });
    insertCard(sqlite, "A2", {
      toolKind: "other",
      title: 'Create the routine "Morning brief"',
      canAlwaysAllow: false,
      requestId: "tool:A2",
    });
    insertCard(sqlite, "A3", {
      toolKind: "other",
      title: "Create a new bot called Scout",
      canAlwaysAllow: false,
      requestId: "tool:A3",
    });
    insertCard(sqlite, "A4", {
      toolKind: "other",
      title: 'Delete the routine "Morning brief"',
      canAlwaysAllow: false,
      requestId: "tool:A4",
    });
    // An engine's card that happens to carry a save title stays the engine's.
    insertCard(sqlite, "A5", {
      toolKind: "other",
      title: "Create the routine x",
      canAlwaysAllow: false,
      requestId: "engine-9",
    });
    sqlite.close();

    const store = openStore({ dataDir: dir });
    // From 4 to the newest migration; later ones (0005 since T52) run after it.
    expect(store.migration?.from).toBe(4);
    expect(store.migration?.to).toBeGreaterThanOrEqual(5);
    const origin = (id: string) => store.approvals.get(id)?.origin;
    expect(["A1", "A2", "A3", "A4", "A5"].map(origin)).toEqual([
      "engine",
      "save",
      "save",
      "kivobot",
      "engine",
    ]);
    store.close();
  });
});

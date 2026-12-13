import { Database } from "bun:sqlite";
import { afterEach, describe, expect, test } from "bun:test";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Item } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { MIGRATIONS_DIR, migrate, readJournal } from "./migrate";
import { DATABASE_FILE, openStore } from "./store";

// Migration 0003_groups (M2, T41) on a database written before it, and what a bot's delete
// leaves: its own chat goes, its group messages stay, and a deleted group leaves no group
// id on runs and cards.

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "kivobot-groups-store-"));
  dirs.push(dir);
  return dir;
}

const bot = examples.bot;
const group = {
  id: "01KGROUP000000000000000001",
  name: "Launch",
  memberIds: [bot.id],
  leadId: bot.id,
  snoozedUntil: null,
  paused: false,
  preview: "",
  unread: 0,
  knownMembers: { [bot.id]: { name: bot.name, avatar: bot.avatar } },
  createdAt: examples.times.t0,
  updatedAt: examples.times.t0,
  lastActivityAt: null,
};

function item(id: string, groupId: string | null): Item {
  return {
    ...examples.items.user_message,
    id,
    botId: bot.id,
    runId: null,
    text: `message ${id}`,
    ...(groupId ? { groupId } : {}),
  } as Item;
}

describe("migration 0003_groups", () => {
  test("keeps every item of a database written before it, with its rowid", () => {
    const dir = tempDir();
    // A database at version 3 (0000 to 0002), as main had it before T41.
    const before = join(dir, "migrations");
    cpSync(MIGRATIONS_DIR, before, { recursive: true });
    const journalPath = join(before, "meta", "_journal.json");
    const journal = JSON.parse(readFileSync(journalPath, "utf8"));
    journal.entries = journal.entries.slice(0, 3);
    writeFileSync(journalPath, JSON.stringify(journal));
    const sqlite = new Database(join(dir, DATABASE_FILE));
    expect(migrate(sqlite, { file: null, dir: before }).to).toBe(3);
    sqlite.run(
      "INSERT INTO items (id, bot_id, run_id, session_id, kind, data, streaming, from_helper, created_at, updated_at) VALUES (?, ?, NULL, NULL, 'user_message', ?, 0, 0, ?, ?)",
      [
        "01K1TEM0000000000000000OLD",
        bot.id,
        JSON.stringify({ text: "from before", queued: false }),
        1,
        1,
      ],
    );
    const rowid = (
      sqlite
        .query("SELECT rowid AS r FROM items WHERE id = ?")
        .get("01K1TEM0000000000000000OLD") as {
        r: number;
      }
    ).r;
    sqlite.close();

    const store = openStore({ dataDir: dir });
    expect(store.migration).toMatchObject({ from: 3, to: readJournal(MIGRATIONS_DIR).length });
    const kept = store.items.get("01K1TEM0000000000000000OLD");
    expect(kept).toMatchObject({ kind: "user_message", text: "from before" });
    expect(kept && "groupId" in kept).toBe(false);
    const check = new Database(join(dir, DATABASE_FILE), { readonly: true });
    const after = check
      .query("SELECT rowid AS r FROM items WHERE id = ?")
      .get("01K1TEM0000000000000000OLD") as { r: number };
    expect(after.r).toBe(rowid);
    check.close();
    store.close();
  });
});

describe("deleting", () => {
  test("a bot's delete keeps its group messages and drops its own chat", () => {
    const store = openStore({ path: ":memory:" });
    store.bots.insert(bot);
    store.groups.insert(group);
    store.items.insert(item("01K1TEM0000000000000000OWN", null));
    store.items.insert(item("01K1TEM000000000000000GRP1", group.id));
    store.bots.delete(bot.id);
    expect(store.items.get("01K1TEM0000000000000000OWN")).toBeNull();
    expect(store.items.get("01K1TEM000000000000000GRP1")).toMatchObject({ groupId: group.id });
    expect(store.groups.get(group.id)?.knownMembers[bot.id]?.name).toBe(bot.name);
    store.close();
  });

  test("a group's delete takes its id off runs and cards", () => {
    const store = openStore({ path: ":memory:" });
    store.bots.insert(bot);
    store.groups.insert(group);
    const run = {
      ...examples.run,
      groupId: group.id,
      request: "hi",
      connectionId: null,
      priority: 0,
      attempt: 0,
      clientId: null,
    };
    store.runs.insert(run);
    store.approvals.insert({
      ...examples.approval,
      runId: run.id,
      groupId: group.id,
      requestId: "r1",
      callId: null,
      decision: null,
      createdAt: examples.times.t0,
    });
    store.groups.delete(group.id);
    expect(store.groups.get(group.id)).toBeNull();
    expect(store.runs.get(run.id)?.groupId).toBeUndefined();
    expect(store.approvals.get(examples.approval.id)?.groupId).toBeUndefined();
    store.close();
  });
});

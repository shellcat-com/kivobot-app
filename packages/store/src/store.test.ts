import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Item } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import type { RunRecord } from "@kivobot/core/ports";
import { MIGRATIONS_DIR, readJournal, SchemaTooNewError } from "./migrate";
import { openStore, type Store } from "./store";

const TABLES = [
  "meta",
  "settings",
  "connections",
  "bots",
  "sessions",
  "items",
  "runs",
  "approvals",
  "questions",
  "permission_rules",
  "routines",
  "routine_runs",
  "team_messages",
  "events",
  "engine_processes",
  "audit_log",
  "app_connections",
  "app_tool_levels",
  "share_grants",
  "workflows",
  "workflow_runs",
];

let dir: string;
let store: Store;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kivobot-store-"));
  store = openStore({ dataDir: dir });
});

afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
});

const bot = examples.bot;
const otherBot = {
  ...examples.bot,
  id: "01KB0T000000000000RESEARCH",
  name: "Researcher",
  slug: "researcher",
  isPrimary: false,
};

function runRecord(overrides: Partial<RunRecord> = {}): RunRecord {
  return {
    ...examples.run,
    request: "Hi",
    connectionId: "claude",
    priority: 0,
    attempt: 0,
    clientId: null,
    ...overrides,
  };
}

describe("migrations", () => {
  test("apply to an empty file and create every table in master plan 6.7", () => {
    expect(store.migration.from).toBe(0);
    expect(store.migration.to).toBe(readJournal(MIGRATIONS_DIR).length);
    expect(store.migration.backup).toBeNull();
    for (const table of TABLES) expect(tableExists(store.path, table)).toBe(true);
    expect(store.integrityOk()).toBe(true);
  });

  test("opening again runs nothing", () => {
    store.close();
    store = openStore({ dataDir: dir });
    expect(store.migration.from).toBe(store.migration.to);
    expect(store.migration.backup).toBeNull();
  });

  test("copy the database to kivobot.db.bak-<version> before a new migration", () => {
    store.bots.insert(bot);
    store.close();

    const migrations = join(dir, "migrations");
    cpSync(MIGRATIONS_DIR, migrations, { recursive: true });
    const journalPath = join(migrations, "meta", "_journal.json");
    const journal = JSON.parse(readFileSync(journalPath, "utf8"));
    const next = journal.entries.length;
    journal.entries.push({
      idx: next,
      version: "6",
      when: 1,
      tag: `${String(next).padStart(4, "0")}_test`,
      breakpoints: true,
    });
    writeFileSync(journalPath, JSON.stringify(journal));
    writeFileSync(
      join(migrations, `${String(next).padStart(4, "0")}_test.sql`),
      "CREATE TABLE `probe` (`id` text PRIMARY KEY NOT NULL);",
    );

    store = openStore({ dataDir: dir, migrationsDir: migrations });
    expect(store.migration.from).toBe(next);
    expect(store.migration.to).toBe(next + 1);
    expect(store.migration.backup).toBe(join(dir, `kivobot.db.bak-${next}`));
    expect(existsSync(join(dir, `kivobot.db.bak-${next}`))).toBe(true);

    const backup = openStore({ path: join(dir, `kivobot.db.bak-${next}`) });
    expect(backup.bots.get(bot.id)?.name).toBe("Kivo");
    backup.close();
  });

  test("a database from a newer build is refused, and left as it was", () => {
    const known = store.migration.to;
    store.meta.set("schema_version", String(known + 1));
    store.bots.insert(bot);
    store.close();
    expect(() => openStore({ dataDir: dir })).toThrow(SchemaTooNewError);
    expect(() => openStore({ dataDir: dir })).toThrow(
      `database version ${known + 1}; this build knows up to ${known}`,
    );
    const raw = new Database(join(dir, "kivobot.db"), { readonly: true });
    expect(raw.query("SELECT value FROM meta WHERE key = 'schema_version'").get()).toEqual({
      value: String(known + 1),
    });
    raw.close();
    // Put it back so afterEach can close a store.
    const fix = new Database(join(dir, "kivobot.db"));
    fix.run(`UPDATE meta SET value = '${known}' WHERE key = 'schema_version'`);
    fix.close();
    store = openStore({ dataDir: dir });
    expect(store.bots.get(bot.id)?.name).toBe("Kivo");
  });

  test("a failing migration rolls back and leaves the version alone", () => {
    store.close();
    const migrations = join(dir, "migrations");
    cpSync(MIGRATIONS_DIR, migrations, { recursive: true });
    const journalPath = join(migrations, "meta", "_journal.json");
    const journal = JSON.parse(readFileSync(journalPath, "utf8"));
    const next = journal.entries.length;
    const tag = `${String(next).padStart(4, "0")}_broken`;
    journal.entries.push({ idx: next, version: "6", when: 1, tag, breakpoints: true });
    writeFileSync(journalPath, JSON.stringify(journal));
    writeFileSync(
      join(migrations, `${tag}.sql`),
      "CREATE TABLE `ok_table` (`id` text);\n--> statement-breakpoint\nNOT SQL;",
    );
    expect(() => openStore({ dataDir: dir, migrationsDir: migrations })).toThrow();
    store = openStore({ dataDir: dir });
    expect(store.migration.from).toBe(next);
    expect(tableExists(store.path, "ok_table")).toBe(false);
  });
});

describe("repositories read back what they write", () => {
  test("meta", () => {
    store.meta.set("k", "v1");
    store.meta.set("k", "v2");
    expect(store.meta.get("k")).toBe("v2");
    store.meta.delete("k");
    expect(store.meta.get("k")).toBeNull();
  });

  test("settings", () => {
    expect(store.settings.get()).toBeNull();
    store.settings.put(examples.settings);
    expect(store.settings.get()).toEqual(examples.settings);
  });

  test("connections and model preferences", () => {
    store.connections.upsert(examples.connection);
    expect(store.connections.get("claude")).toEqual(examples.connection);
    store.connections.upsert({ ...examples.connection, state: "needs_sign_in" });
    expect(store.connections.list()).toHaveLength(1);
    expect(store.connections.get("claude")?.state).toBe("needs_sign_in");
    expect(store.connections.getModelPrefs("claude")).toEqual({});
    store.connections.setModelPrefs("claude", { m1: { favorite: true, hidden: false } });
    expect(store.connections.getModelPrefs("claude")).toEqual({
      m1: { favorite: true, hidden: false },
    });
    store.connections.remove("claude");
    expect(store.connections.get("claude")).toBeNull();
  });

  test("bots", () => {
    store.bots.insert(bot);
    expect(store.bots.get(bot.id)).toEqual(bot);
    expect(store.bots.getBySlug("kivo")?.id).toBe(bot.id);
    const changed = {
      ...bot,
      name: "Kivo 2",
      allowedAppIds: ["notion"],
      snoozedUntil: "2026-11-24T09:00:00.000Z",
    };
    store.bots.update(changed);
    expect(store.bots.get(bot.id)).toEqual(changed);
    // T33: the picker's saved answer reads back, and clearing it leaves the field out.
    store.bots.update({ ...changed, otherModelChoice: "once" });
    expect(store.bots.get(bot.id)?.otherModelChoice).toBe("once");
    store.bots.update({ ...changed, otherModelChoice: null });
    expect(store.bots.get(bot.id)).toEqual(changed);
    // T52: the reply style reads back; a bot without one leaves the field out.
    store.bots.update({ ...changed, replyStyle: "short" });
    expect(store.bots.get(bot.id)?.replyStyle).toBe("short");
    store.bots.update({ ...changed });
    expect(store.bots.get(bot.id)).toEqual(changed);
    // T43: allowed skills read back; an empty list leaves the field out.
    store.bots.update({ ...changed, skills: ["small-steps"] });
    expect(store.bots.get(bot.id)?.skills).toEqual(["small-steps"]);
    store.bots.update({ ...changed, skills: [] });
    expect(store.bots.get(bot.id)).toEqual(changed);
    store.bots.insert(otherBot);
    expect(store.bots.list().map((b) => b.id)).toEqual([bot.id, otherBot.id]);
    expect(() => store.bots.insert({ ...otherBot, id: "01KB0T0000000000000000OTHER" })).toThrow();
  });

  test("sessions", () => {
    store.bots.insert(bot);
    const session = {
      id: "01KSESS0000000000000000001",
      botId: bot.id,
      connectionId: "claude",
      workspacePath: "/tmp/kivo",
      engineSessionId: null,
      scope: "bot" as const,
      parentRunId: null,
      startedAt: "2026-11-23T09:00:00.000Z",
      endedAt: null,
      endReason: null,
    };
    store.sessions.insert(session);
    expect(store.sessions.get(session.id)).toEqual(session);
    store.sessions.setEngineSessionId(session.id, "engine-1");
    expect(store.sessions.current(bot.id, "bot")?.engineSessionId).toBe("engine-1");
    expect(store.sessions.listOpen()).toHaveLength(1);
    store.sessions.end(session.id, "2026-11-23T10:00:00.000Z", "reset");
    expect(store.sessions.current(bot.id, "bot")).toBeNull();
    expect(store.sessions.get(session.id)?.endReason).toBe("reset");
  });

  test("items, every kind", () => {
    store.bots.insert(bot);
    for (const item of Object.values(examples.items) as Item[]) {
      store.items.insert(item);
      expect(store.items.get(item.id)).toEqual(item);
    }
    const message = examples.items.bot_message;
    store.items.update({ ...message, text: "Hello there", streaming: true });
    expect(store.items.get(message.id)).toMatchObject({ text: "Hello there", streaming: true });
    expect(store.items.listStreaming().map((i) => i.id)).toEqual([message.id]);
    expect(store.items.listForRun(examples.run.id).length).toBeGreaterThan(0);
    expect(store.items.latestCreatedAt(bot.id)).toBe(message.createdAt);
    // Clear history (T35): only the bot's items made at or before the time go.
    const all = Object.values(examples.items) as Item[];
    const cut = [...all.map((i) => i.createdAt)].sort()[0] ?? message.createdAt;
    const early = all.filter((i) => i.createdAt <= cut).length;
    expect(store.items.deleteForBot("someone-else", cut)).toBe(0);
    expect(store.items.deleteForBot(bot.id, cut)).toBe(early);
    expect(store.items.deleteForBot(bot.id, "2999-01-01T00:00:00.000Z")).toBe(all.length - early);
    expect(store.items.latestCreatedAt(bot.id)).toBeNull();
  });

  test("runs", () => {
    store.bots.insert(bot);
    const run = runRecord();
    store.runs.insert(run);
    expect(store.runs.get(run.id)).toEqual(run);
    const helper = runRecord({ ...examples.helperRun, request: "Check it", priority: 0 });
    store.runs.insert(helper);
    expect(store.runs.get(helper.id)).toEqual(helper);
    expect(store.runs.listChildren(run.id).map((r) => r.id)).toEqual([helper.id]);
    expect(store.runs.listByStatus(["running"]).map((r) => r.id)).toEqual([helper.id]);
    expect(store.runs.listRecent({ limit: 10 })).toHaveLength(2);
    store.runs.update({ ...run, clientId: "c-1" });
    expect(store.runs.findByClientId(bot.id, "c-1")?.id).toBe(run.id);
    expect(store.runs.findByClientId(bot.id, "c-2")).toBeNull();
  });

  test("queued runs start by priority, then oldest first", () => {
    store.bots.insert(bot);
    const base = { status: "queued" as const, startedAt: null, endedAt: null, sessionId: null };
    store.runs.insert(
      runRecord({
        ...base,
        id: "01KRVN0000000000000000000A",
        queuedAt: "2026-11-23T09:00:01.000Z",
      }),
    );
    store.runs.insert(
      runRecord({
        ...base,
        id: "01KRVN0000000000000000000B",
        queuedAt: "2026-11-23T09:00:00.000Z",
      }),
    );
    store.runs.insert(
      runRecord({
        ...base,
        id: "01KRVN0000000000000000000C",
        queuedAt: "2026-11-23T09:00:02.000Z",
        priority: 1,
      }),
    );
    expect(store.runs.listQueued(bot.id).map((r) => r.id)).toEqual([
      "01KRVN0000000000000000000C",
      "01KRVN0000000000000000000B",
      "01KRVN0000000000000000000A",
    ]);
  });

  test("approvals and questions", () => {
    store.bots.insert(bot);
    const approval = {
      ...examples.approval,
      requestId: "req-1",
      callId: "call-1",
      decision: null,
      createdAt: "2026-11-23T09:00:00.000Z",
    };
    store.approvals.insert(approval);
    expect(store.approvals.get(approval.id)).toEqual(approval);
    store.approvals.update({ ...approval, status: "allowed", decision: "allow_once" });
    expect(store.approvals.listByStatus(["pending"])).toHaveLength(0);
    expect(store.approvals.listForRun(approval.runId)[0]?.decision).toBe("allow_once");

    const question = {
      ...examples.question,
      requestId: "req-2",
      createdAt: "2026-11-23T09:00:00.000Z",
      answeredAt: null,
    };
    store.questions.insert(question);
    expect(store.questions.get(question.id)).toEqual(question);
    store.questions.update({ ...question, status: "answered", answers: { q1: ["src"] } });
    expect(store.questions.listForRun(question.runId)[0]?.answers).toEqual({ q1: ["src"] });
    expect(store.questions.listByStatus(["pending"])).toHaveLength(0);
  });

  test("permission rules", () => {
    store.bots.insert(bot);
    const rule = { ...examples.rule, scope: "bot" as const, sessionId: null };
    store.permissionRules.insert(rule);
    expect(store.permissionRules.get(rule.id)).toEqual(rule);
    expect(store.permissionRules.list(bot.id)).toEqual([rule]);
    store.permissionRules.delete(rule.id);
    expect(store.permissionRules.list(bot.id)).toEqual([]);
  });

  test("routines and routine runs", () => {
    store.bots.insert(bot);
    const routine = {
      ...examples.routine,
      createdAt: "2026-11-23T09:00:00.000Z",
      updatedAt: "2026-11-23T09:00:00.000Z",
    };
    store.routines.insert(routine);
    expect(store.routines.get(routine.id)).toEqual(routine);
    store.routines.update({ ...routine, enabled: false });
    expect(store.routines.list(bot.id)[0]?.enabled).toBe(false);
    expect(store.routines.listAll()).toHaveLength(1);
    store.routineRuns.insert(examples.routineRun);
    expect(store.routineRuns.get(examples.routineRun.id)).toEqual(examples.routineRun);
    store.routineRuns.update({ ...examples.routineRun, note: "done" });
    expect(store.routineRuns.list(routine.id, 10)[0]?.note).toBe("done");
    store.routines.delete(routine.id);
    expect(store.routines.get(routine.id)).toBeNull();
    expect(store.routineRuns.list(routine.id, 10)).toEqual([]);
  });

  test("team messages", () => {
    store.bots.insert(bot);
    store.bots.insert(otherBot);
    const message = {
      ...examples.teamExchange,
      fromBotId: bot.id,
      toBotId: otherBot.id,
      fromRunId: null,
      toRunId: null,
      depth: 1,
    };
    store.teamMessages.insert(message);
    expect(store.teamMessages.get(message.id)).toEqual(message);
    store.teamMessages.update({ ...message, reply: "Done", status: "answered" });
    expect(store.teamMessages.listForBot(otherBot.id, 10)[0]?.reply).toBe("Done");
  });

  test("team messages: every waiting one oldest first, and a count by asking run with no limit", () => {
    store.bots.insert(bot);
    store.bots.insert(otherBot);
    const base = {
      ...examples.teamExchange,
      fromBotId: bot.id,
      toBotId: otherBot.id,
      toRunId: null,
      depth: 1,
    };
    for (let i = 0; i < 600; i++) {
      store.teamMessages.insert({
        ...base,
        id: `m${String(i).padStart(4, "0")}`,
        status: i % 2 === 0 ? "waiting" : "answered",
        askedAt: new Date(Date.parse(base.askedAt) + i * 1000).toISOString(),
        fromRunId: i < 7 ? "run-a" : "run-b",
      });
    }
    const waiting = store.teamMessages.listByStatus("waiting");
    expect(waiting.length).toBe(300);
    expect(waiting[0]?.id).toBe("m0000");
    expect(waiting.at(-1)?.id).toBe("m0598");
    expect(store.teamMessages.countFromRun("run-a")).toBe(7);
    expect(store.teamMessages.countFromRun("run-b")).toBe(593);
    expect(store.teamMessages.countFromRun("none")).toBe(0);
  });

  test("engine processes, audit log", () => {
    const process = {
      id: "p1",
      pid: 4242,
      startKey: "Mon Nov 23 09:00:00 2026",
      botId: bot.id,
      connectionId: "claude",
      sessionId: null,
      startedAt: "2026-11-23T09:00:00.000Z",
    };
    store.engineProcesses.insert(process);
    expect(store.engineProcesses.list()).toEqual([process]);
    store.engineProcesses.delete("p1");
    expect(store.engineProcesses.list()).toEqual([]);

    const id = store.auditLog.append({
      at: "2026-11-23T09:00:00.000Z",
      action: "bot.created",
      botId: bot.id,
      detail: { name: "Kivo" },
    });
    expect(store.auditLog.list(5)).toEqual([
      {
        id,
        at: "2026-11-23T09:00:00.000Z",
        action: "bot.created",
        botId: bot.id,
        detail: { name: "Kivo" },
      },
    ]);
  });

  test("app connections and tool levels", () => {
    const app = {
      appId: "notion",
      kind: "online" as const,
      name: "Notion",
      url: "https://mcp.notion.com/mcp",
      command: null,
      state: "connected" as const,
      host: "mcp.notion.com",
      error: null,
      connectedAt: "2026-11-23T09:00:00.000Z",
      meta: { protocol: "streamable" },
      createdAt: "2026-11-23T09:00:00.000Z",
      updatedAt: "2026-11-23T09:00:00.000Z",
    };
    store.appConnections.upsert(app);
    expect(store.appConnections.get("notion")).toEqual(app);
    const level = {
      appId: "notion",
      tool: "search",
      level: "always_allow" as const,
      effect: "read" as const,
      title: "Search",
      description: "Find pages",
      updatedAt: "2026-11-23T09:00:00.000Z",
    };
    store.appToolLevels.upsert(level);
    store.appToolLevels.upsert({ ...level, level: "blocked" });
    expect(store.appToolLevels.list("notion")).toEqual([{ ...level, level: "blocked" }]);
    store.appConnections.delete("notion");
    expect(store.appToolLevels.list("notion")).toEqual([]);
  });

  test("share grants", () => {
    store.bots.insert(bot);
    store.bots.insert(otherBot);
    const grant = {
      ...examples.shareGrant,
      readerBotId: bot.id,
      sourceBotId: otherBot.id,
      createdAt: "2026-11-23T09:00:00.000Z",
      endedAt: null,
    };
    store.shareGrants.insert(grant);
    expect(store.shareGrants.get(grant.id)).toEqual(grant);
    store.shareGrants.update({ ...grant, endedAt: "2026-11-23T10:00:00.000Z" });
    expect(store.shareGrants.listForBot(otherBot.id)[0]?.endedAt).toBe("2026-11-23T10:00:00.000Z");
  });
});

describe("workflows (T43)", () => {
  const { workflow, workflowRun } = examples;
  const later = (n: number) => new Date(Date.parse(workflowRun.startedAt) + n * 1000).toISOString();

  test("workflows and their runs read back, newest run first, and trim keeps open ones", () => {
    store.workflows.insert(workflow);
    store.workflows.insert({ ...workflow, id: "01KWFLOW000000000000000002", name: "Another" });
    expect(store.workflows.get(workflow.id)).toEqual(workflow);
    expect(store.workflows.list().map((w) => w.name)).toEqual(["Another", "Weekly report"]);
    store.workflows.update({ ...workflow, routineId: "01KR0VT0000000000000000001" });
    expect(store.workflows.get(workflow.id)?.routineId).toBe("01KR0VT0000000000000000001");

    for (let i = 0; i < 4; i++) {
      store.workflowRuns.insert({
        ...workflowRun,
        id: `01KWFRUN00000000000000000${i}`,
        startedAt: later(i),
        status: i === 3 ? "running" : "completed",
        endedAt: i === 3 ? null : later(i + 1),
      });
    }
    expect(store.workflowRuns.get("01KWFRUN000000000000000001")?.steps).toEqual(workflowRun.steps);
    expect(store.workflowRuns.list({ limit: 2 }).map((r) => r.id)).toEqual([
      "01KWFRUN000000000000000003",
      "01KWFRUN000000000000000002",
    ]);
    expect(store.workflowRuns.listByStatus(["running"]).map((r) => r.id)).toEqual([
      "01KWFRUN000000000000000003",
    ]);
    expect(store.workflowRuns.trim(workflow.id, 1)).toBe(2);
    expect(
      store.workflowRuns.list({ workflowId: workflow.id, limit: 10 }).map((r) => r.id),
    ).toEqual(["01KWFRUN000000000000000003", "01KWFRUN000000000000000002"]);
  });

  test("deleting a workflow deletes its runs", () => {
    store.workflows.insert(workflow);
    store.workflowRuns.insert(workflowRun);
    store.workflows.delete(workflow.id);
    expect(store.workflowRuns.get(workflowRun.id)).toBeNull();
  });

  test("a run needs its workflow", () => {
    expect(() => store.workflowRuns.insert(workflowRun)).toThrow();
  });
});

describe("chat history", () => {
  function message(n: number, overrides: Partial<Item> = {}): Item {
    const at = new Date(Date.parse("2026-11-23T09:00:00.000Z") + n * 1000).toISOString();
    return {
      ...examples.items.user_message,
      id: `01K1TEM00000000000000000${String(n).padStart(2, "0")}`,
      text: `m${n}`,
      createdAt: at,
      updatedAt: at,
      ...overrides,
    } as Item;
  }

  test("pages from the newest back, oldest first within a page", () => {
    store.bots.insert(bot);
    for (let n = 1; n <= 5; n++) store.items.insert(message(n));
    const newest = store.items.history(bot.id, { limit: 2, mainChatOnly: true });
    expect(newest.items.map((i) => i.id.slice(-2))).toEqual(["04", "05"]);
    expect(newest.hasMore).toBe(true);
    const older = store.items.history(bot.id, {
      limit: 2,
      before: newest.items[0]?.id,
      mainChatOnly: true,
    });
    expect(older.items.map((i) => i.id.slice(-2))).toEqual(["02", "03"]);
    const oldest = store.items.history(bot.id, {
      limit: 2,
      before: older.items[0]?.id,
      mainChatOnly: true,
    });
    expect(oldest.items.map((i) => i.id.slice(-2))).toEqual(["01"]);
    expect(oldest.hasMore).toBe(false);
  });

  test("orders by createdAt, so a queued message that moved later sorts later", () => {
    store.bots.insert(bot);
    store.items.insert(message(1));
    store.items.insert(message(3));
    store.items.insert(message(2, { createdAt: "2026-11-23T09:00:09.000Z" }));
    const page = store.items.history(bot.id, { limit: 10, mainChatOnly: true });
    expect(page.items.map((i) => i.id.slice(-2))).toEqual(["01", "03", "02"]);
  });

  test("leaves out a helper's items except its cards", () => {
    store.bots.insert(bot);
    store.items.insert(message(1));
    store.items.insert(message(2, { fromHelper: true }));
    store.items.insert({
      ...examples.items.approval,
      id: "01K1TEM0000000000000000003",
      fromHelper: true,
      createdAt: "2026-11-23T09:00:03.000Z",
    });
    const main = store.items.history(bot.id, { limit: 10, mainChatOnly: true });
    expect(main.items.map((i) => i.id.slice(-2))).toEqual(["01", "03"]);
    const all = store.items.history(bot.id, { limit: 10, mainChatOnly: false });
    expect(all.items).toHaveLength(3);
  });
});

describe("events", () => {
  test("append in order, read since a seq, and keep seq growing after a trim", () => {
    expect(store.events.lastSeq()).toBe(0);
    expect(store.events.firstSeq()).toBeNull();
    const seqs = [1, 2, 3, 4, 5].map((n) =>
      store.events.append({ type: "notice", level: "info", text: `n${n}` }, examples.run.queuedAt),
    );
    expect(seqs).toEqual([1, 2, 3, 4, 5]);
    expect(store.events.since(2, 10).map((e) => e.seq)).toEqual([3, 4, 5]);
    expect(store.events.since(2, 1).map((e) => e.seq)).toEqual([3]);
    expect(store.events.since(0, 10)[0]?.event).toEqual({
      type: "notice",
      level: "info",
      text: "n1",
    });
    expect(store.events.trim(2)).toBe(3);
    expect(store.events.firstSeq()).toBe(4);
    expect(store.events.lastSeq()).toBe(5);
    store.close();
    store = openStore({ dataDir: dir });
    expect(
      store.events.append({ type: "notice", level: "info", text: "n6" }, examples.run.queuedAt),
    ).toBe(6);
  });
});

describe("transactions and foreign keys", () => {
  test("a throw rolls back, nested calls use savepoints", () => {
    expect(() =>
      store.tx(() => {
        store.meta.set("a", "1");
        throw new Error("stop");
      }),
    ).toThrow("stop");
    expect(store.meta.get("a")).toBeNull();

    store.tx(() => {
      store.meta.set("outer", "1");
      expect(() =>
        store.tx(() => {
          store.meta.set("inner", "1");
          throw new Error("inner");
        }),
      ).toThrow("inner");
    });
    expect(store.meta.get("outer")).toBe("1");
    expect(store.meta.get("inner")).toBeNull();
  });

  test("deleting a bot removes its items, runs, sessions, and cards", () => {
    store.bots.insert(bot);
    store.items.insert(examples.items.user_message);
    store.runs.insert(runRecord());
    store.approvals.insert({
      ...examples.approval,
      requestId: "r",
      callId: null,
      decision: null,
      createdAt: examples.run.queuedAt,
    });
    store.bots.delete(bot.id);
    expect(store.items.get(examples.items.user_message.id)).toBeNull();
    expect(store.runs.get(examples.run.id)).toBeNull();
    expect(store.approvals.get(examples.approval.id)).toBeNull();
  });
});

function tableExists(path: string, name: string): boolean {
  const db = new Database(path, { readonly: true });
  const row = db
    .query("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(name);
  db.close();
  return row !== null;
}

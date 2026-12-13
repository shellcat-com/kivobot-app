import type {
  Bot,
  Connection,
  Item,
  RoutineRun,
  Settings,
  Workflow,
  WorkflowRun,
} from "@kivobot/contracts";
import type {
  AppConnectionRecord,
  ApprovalRecord,
  AppToolLevelRecord,
  AuditEntry,
  CoreStore,
  EngineProcessRecord,
  GroupRecord,
  ModelPrefs,
  PermissionRuleRecord,
  QuestionRecord,
  RoutineRecord,
  RunRecord,
  SessionRecord,
  ShareGrantRecord,
  StoredEvent,
  TeamMessageRecord,
} from "../ports";

// An in-memory CoreStore for core's tests. It follows the SQLite store's ordering rules.
// Every value is copied on the way in and out, so a test cannot change stored state by
// holding a reference. `tx` keeps a snapshot and restores it on a throw.

const copy = <T>(value: T): T => structuredClone(value);
function byTime<T extends { id: string }>(time: (x: T) => string) {
  return (a: T, b: T) => time(a).localeCompare(time(b)) || a.id.localeCompare(b.id);
}

interface Tables {
  meta: Map<string, string>;
  settings: Settings | null;
  connections: Map<string, Connection>;
  modelPrefs: Map<string, ModelPrefs>;
  bots: Map<string, Bot>;
  sessions: Map<string, SessionRecord>;
  items: Map<string, Item>;
  runs: Map<string, RunRecord>;
  approvals: Map<string, ApprovalRecord>;
  questions: Map<string, QuestionRecord>;
  rules: Map<string, PermissionRuleRecord>;
  routines: Map<string, RoutineRecord>;
  routineRuns: Map<string, RoutineRun>;
  team: Map<string, TeamMessageRecord>;
  events: StoredEvent[];
  lastSeq: number;
  processes: Map<string, EngineProcessRecord>;
  audit: AuditEntry[];
  apps: Map<string, AppConnectionRecord>;
  toolLevels: Map<string, AppToolLevelRecord>;
  grants: Map<string, ShareGrantRecord>;
  groups: Map<string, GroupRecord>;
  workflows: Map<string, Workflow>;
  workflowRuns: Map<string, WorkflowRun>;
}

function emptyTables(): Tables {
  return {
    meta: new Map(),
    settings: null,
    connections: new Map(),
    modelPrefs: new Map(),
    bots: new Map(),
    sessions: new Map(),
    items: new Map(),
    runs: new Map(),
    approvals: new Map(),
    questions: new Map(),
    rules: new Map(),
    routines: new Map(),
    routineRuns: new Map(),
    team: new Map(),
    events: [],
    lastSeq: 0,
    processes: new Map(),
    audit: [],
    apps: new Map(),
    toolLevels: new Map(),
    grants: new Map(),
    groups: new Map(),
    workflows: new Map(),
    workflowRuns: new Map(),
  };
}

/** One page of a chat, as the SQLite store pages it: oldest first, `limit` before `before`. */
function page(
  all: Item[],
  query: { before?: string; limit: number; mainChatOnly: boolean },
): { items: Item[]; hasMore: boolean } {
  let list = all
    .filter(
      (i) => !query.mainChatOnly || !i.fromHelper || i.kind === "approval" || i.kind === "question",
    )
    .sort(byTime((i) => i.createdAt));
  if (query.before !== undefined) {
    const index = list.findIndex((i) => i.id === query.before);
    if (index === -1) return { items: [], hasMore: false };
    list = list.slice(0, index);
  }
  const slice = list.slice(Math.max(0, list.length - query.limit));
  return { items: slice.map(copy), hasMore: list.length > query.limit };
}

export function createMemoryStore(): CoreStore {
  let t = emptyTables();
  const values = <T>(map: Map<string, T>) => [...map.values()].map(copy);

  function deleteBotCascade(botId: string) {
    t.bots.delete(botId);
    // The bot's own chat goes; its messages in group chats stay (T41).
    for (const [id, item] of t.items) if (item.botId === botId && !item.groupId) t.items.delete(id);
    for (const map of [t.sessions, t.runs, t.approvals, t.questions, t.rules, t.routines] as Array<
      Map<string, { botId: string }>
    >) {
      for (const [id, row] of map) if (row.botId === botId) map.delete(id);
    }
    for (const [id, row] of t.team)
      if (row.fromBotId === botId || row.toBotId === botId) t.team.delete(id);
    for (const [id, row] of t.grants)
      if (row.readerBotId === botId || row.sourceBotId === botId) t.grants.delete(id);
    for (const [id, row] of t.routineRuns)
      if (!t.routines.has(row.routineId)) t.routineRuns.delete(id);
  }

  const store: CoreStore = {
    meta: {
      get: (key) => t.meta.get(key) ?? null,
      set: (key, value) => void t.meta.set(key, value),
      delete: (key) => void t.meta.delete(key),
    },
    settings: {
      get: () => (t.settings ? copy(t.settings) : null),
      put: (settings) => {
        t.settings = copy(settings);
      },
    },
    connections: {
      list: () => values(t.connections).sort((a, b) => a.id.localeCompare(b.id)),
      get: (id) => (t.connections.has(id) ? copy(t.connections.get(id) ?? null) : null),
      upsert: (c) => void t.connections.set(c.id, copy(c)),
      remove: (id) => {
        t.connections.delete(id);
        t.modelPrefs.delete(id);
      },
      getModelPrefs: (id) => copy(t.modelPrefs.get(id) ?? {}),
      setModelPrefs: (id, prefs) => void t.modelPrefs.set(id, copy(prefs)),
    },
    bots: {
      list: () => values(t.bots).sort(byTime((b) => b.createdAt)),
      get: (id) => copy(t.bots.get(id) ?? null),
      getBySlug: (slug) => copy([...t.bots.values()].find((b) => b.slug === slug) ?? null),
      insert: (bot) => {
        if (t.bots.has(bot.id)) throw new Error(`bot ${bot.id} exists`);
        if ([...t.bots.values()].some((b) => b.slug === bot.slug)) throw new Error("slug taken");
        t.bots.set(bot.id, copy(bot));
      },
      update: (bot) => void (t.bots.has(bot.id) && t.bots.set(bot.id, copy(bot))),
      delete: deleteBotCascade,
    },
    sessions: {
      get: (id) => copy(t.sessions.get(id) ?? null),
      current: (botId, scope) =>
        copy(
          [...t.sessions.values()]
            .filter((s) => s.botId === botId && s.scope === scope && s.endedAt === null)
            .sort(byTime((s) => s.startedAt))
            .at(-1) ?? null,
        ),
      insert: (s) => void t.sessions.set(s.id, copy(s)),
      setEngineSessionId: (id, engineSessionId) => {
        const s = t.sessions.get(id);
        if (s) s.engineSessionId = engineSessionId;
      },
      end: (id, at, reason) => {
        const s = t.sessions.get(id);
        if (s) {
          s.endedAt = at;
          s.endReason = reason;
        }
      },
      listOpen: () =>
        values(t.sessions)
          .filter((s) => s.endedAt === null)
          .sort(byTime((s) => s.startedAt)),
    },
    items: {
      get: (id) => copy(t.items.get(id) ?? null),
      insert: (item) => {
        if (t.items.has(item.id)) throw new Error(`item ${item.id} exists`);
        t.items.set(item.id, copy(item));
      },
      update: (item) => void (t.items.has(item.id) && t.items.set(item.id, copy(item))),
      history: (botId, query) =>
        page(
          [...t.items.values()].filter((i) => i.botId === botId && (i.groupId ?? null) === null),
          query,
        ),
      groupHistory: (groupId, query) =>
        page(
          [...t.items.values()].filter((i) => i.groupId === groupId),
          query,
        ),
      deleteForGroup: (groupId) => {
        let n = 0;
        for (const [id, i] of t.items) {
          if (i.groupId === groupId) {
            t.items.delete(id);
            n += 1;
          }
        }
        return n;
      },
      listForRun: (runId) =>
        values(t.items)
          .filter((i) => i.runId === runId)
          .sort(byTime((i) => i.createdAt)),
      listStreaming: () =>
        values(t.items)
          .filter((i) => "streaming" in i && i.streaming)
          .sort(byTime((i) => i.createdAt)),
      latestCreatedAt: (botId) =>
        [...t.items.values()]
          .filter((i) => i.botId === botId)
          .map((i) => i.createdAt)
          .sort()
          .at(-1) ?? null,
      deleteForBot: (botId, upTo) => {
        const cut = Date.parse(upTo);
        let n = 0;
        for (const [id, i] of t.items) {
          if (i.botId === botId && (i.groupId ?? null) === null && Date.parse(i.createdAt) <= cut) {
            t.items.delete(id);
            n += 1;
          }
        }
        return n;
      },
    },
    runs: {
      get: (id) => copy(t.runs.get(id) ?? null),
      insert: (run) => {
        if (t.runs.has(run.id)) throw new Error(`run ${run.id} exists`);
        if (run.clientId !== null && store.runs.findByClientId(run.botId, run.clientId))
          throw new Error("client id used");
        t.runs.set(run.id, copy(run));
      },
      update: (run) => void (t.runs.has(run.id) && t.runs.set(run.id, copy(run))),
      listByStatus: (statuses) =>
        values(t.runs)
          .filter((r) => statuses.includes(r.status))
          .sort(byTime((r) => r.queuedAt)),
      listQueued: (botId) =>
        values(t.runs)
          .filter((r) => r.botId === botId && r.status === "queued")
          .sort(
            (a, b) =>
              b.priority - a.priority ||
              a.queuedAt.localeCompare(b.queuedAt) ||
              a.id.localeCompare(b.id),
          ),
      listRecent: (query) =>
        values(t.runs)
          .filter((r) => query.since === undefined || r.queuedAt >= query.since)
          .sort(byTime((r) => r.queuedAt))
          .reverse()
          .slice(0, query.limit),
      listChildren: (parentRunId) =>
        values(t.runs)
          .filter((r) => r.parentRunId === parentRunId)
          .sort(byTime((r) => r.queuedAt)),
      findByClientId: (botId, clientId) =>
        copy(
          [...t.runs.values()].find((r) => r.botId === botId && r.clientId === clientId) ?? null,
        ),
    },
    approvals: {
      get: (id) => copy(t.approvals.get(id) ?? null),
      insert: (a) => void t.approvals.set(a.id, copy(a)),
      update: (a) => void (t.approvals.has(a.id) && t.approvals.set(a.id, copy(a))),
      listByStatus: (statuses) =>
        values(t.approvals)
          .filter((a) => statuses.includes(a.status))
          .sort(byTime((a) => a.createdAt)),
      listForRun: (runId) =>
        values(t.approvals)
          .filter((a) => a.runId === runId)
          .sort(byTime((a) => a.createdAt)),
    },
    questions: {
      get: (id) => copy(t.questions.get(id) ?? null),
      insert: (q) => void t.questions.set(q.id, copy(q)),
      update: (q) => void (t.questions.has(q.id) && t.questions.set(q.id, copy(q))),
      listByStatus: (statuses) =>
        values(t.questions)
          .filter((q) => statuses.includes(q.status))
          .sort(byTime((q) => q.createdAt)),
      listForRun: (runId) =>
        values(t.questions)
          .filter((q) => q.runId === runId)
          .sort(byTime((q) => q.createdAt)),
    },
    permissionRules: {
      list: (botId) =>
        values(t.rules)
          .filter((r) => r.botId === botId)
          .sort(byTime((r) => r.createdAt)),
      get: (id) => copy(t.rules.get(id) ?? null),
      insert: (r) => void t.rules.set(r.id, copy(r)),
      delete: (id) => void t.rules.delete(id),
    },
    routines: {
      list: (botId) => values(t.routines).filter((r) => r.botId === botId),
      listAll: () => values(t.routines),
      get: (id) => copy(t.routines.get(id) ?? null),
      insert: (r) => void t.routines.set(r.id, copy(r)),
      update: (r) => void (t.routines.has(r.id) && t.routines.set(r.id, copy(r))),
      delete: (id) => {
        t.routines.delete(id);
        for (const [rid, row] of t.routineRuns) if (row.routineId === id) t.routineRuns.delete(rid);
      },
    },
    routineRuns: {
      list: (routineId, limit) =>
        values(t.routineRuns)
          .filter((r) => r.routineId === routineId)
          .sort((a, b) => b.firedAt.localeCompare(a.firedAt) || b.id.localeCompare(a.id))
          .slice(0, limit),
      get: (id) => copy(t.routineRuns.get(id) ?? null),
      insert: (r) => void t.routineRuns.set(r.id, copy(r)),
      update: (r) => void (t.routineRuns.has(r.id) && t.routineRuns.set(r.id, copy(r))),
    },
    teamMessages: {
      get: (id) => copy(t.team.get(id) ?? null),
      insert: (m) => void t.team.set(m.id, copy(m)),
      update: (m) => void (t.team.has(m.id) && t.team.set(m.id, copy(m))),
      listForBot: (botId, limit) =>
        values(t.team)
          .filter((m) => m.fromBotId === botId || m.toBotId === botId)
          .sort((a, b) => b.askedAt.localeCompare(a.askedAt) || b.id.localeCompare(a.id))
          .slice(0, limit),
      listByStatus: (status) =>
        values(t.team)
          .filter((m) => m.status === status)
          .sort((a, b) => a.askedAt.localeCompare(b.askedAt) || a.id.localeCompare(b.id)),
      countFromRun: (runId) => values(t.team).filter((m) => m.fromRunId === runId).length,
    },
    events: {
      append: (event, at) => {
        t.lastSeq += 1;
        t.events.push({ seq: t.lastSeq, event: copy(event), at });
        return t.lastSeq;
      },
      lastSeq: () => t.lastSeq,
      firstSeq: () => t.events[0]?.seq ?? null,
      since: (afterSeq, limit) =>
        t.events
          .filter((e) => e.seq > afterSeq)
          .slice(0, limit)
          .map(copy),
      trim: (keep) => {
        const drop = Math.max(0, t.events.length - keep);
        t.events = t.events.slice(drop);
        return drop;
      },
    },
    engineProcesses: {
      list: () => values(t.processes),
      insert: (p) => void t.processes.set(p.id, copy(p)),
      delete: (id) => void t.processes.delete(id),
    },
    auditLog: {
      append: (entry) => {
        const id = t.audit.length + 1;
        t.audit.push({ ...copy(entry), id });
        return id;
      },
      list: (limit) => [...t.audit].reverse().slice(0, limit).map(copy),
    },
    appConnections: {
      list: () => values(t.apps),
      get: (appId) => copy(t.apps.get(appId) ?? null),
      upsert: (a) => void t.apps.set(a.appId, copy(a)),
      delete: (appId) => {
        t.apps.delete(appId);
        for (const [key, row] of t.toolLevels) if (row.appId === appId) t.toolLevels.delete(key);
      },
    },
    appToolLevels: {
      list: (appId) =>
        values(t.toolLevels)
          .filter((l) => l.appId === appId)
          .sort((a, b) => a.tool.localeCompare(b.tool)),
      upsert: (l) => void t.toolLevels.set(`${l.appId}\u0000${l.tool}`, copy(l)),
      delete: (appId, tool) => void t.toolLevels.delete(`${appId}\u0000${tool}`),
    },
    shareGrants: {
      get: (id) => copy(t.grants.get(id) ?? null),
      listForBot: (botId) =>
        values(t.grants)
          .filter((g) => g.readerBotId === botId || g.sourceBotId === botId)
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
      insert: (g) => void t.grants.set(g.id, copy(g)),
      update: (g) => void (t.grants.has(g.id) && t.grants.set(g.id, copy(g))),
    },
    groups: {
      list: () => values(t.groups).sort(byTime((g) => g.createdAt)),
      get: (id) => copy(t.groups.get(id) ?? null),
      insert: (g) => {
        if (t.groups.has(g.id)) throw new Error(`group ${g.id} exists`);
        t.groups.set(g.id, copy(g));
      },
      update: (g) => void (t.groups.has(g.id) && t.groups.set(g.id, copy(g))),
      delete: (id) => {
        t.groups.delete(id);
        for (const map of [t.runs, t.approvals, t.questions] as Array<
          Map<string, { groupId?: string | null }>
        >) {
          for (const row of map.values()) if (row.groupId === id) row.groupId = null;
        }
      },
    },
    workflows: {
      list: () =>
        values(t.workflows).sort(
          (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
        ),
      get: (id) => copy(t.workflows.get(id) ?? null),
      insert: (w) => {
        if (t.workflows.has(w.id)) throw new Error(`workflow ${w.id} exists`);
        t.workflows.set(w.id, copy(w));
      },
      update: (w) => void (t.workflows.has(w.id) && t.workflows.set(w.id, copy(w))),
      delete: (id) => {
        t.workflows.delete(id);
        for (const [key, run] of t.workflowRuns)
          if (run.workflowId === id) t.workflowRuns.delete(key);
      },
    },
    workflowRuns: {
      get: (id) => copy(t.workflowRuns.get(id) ?? null),
      insert: (r) => {
        if (!t.workflows.has(r.workflowId)) throw new Error("FOREIGN KEY constraint failed");
        t.workflowRuns.set(r.id, copy(r));
      },
      update: (r) => void (t.workflowRuns.has(r.id) && t.workflowRuns.set(r.id, copy(r))),
      list: ({ workflowId, limit }) =>
        values(t.workflowRuns)
          .filter((r) => workflowId === undefined || r.workflowId === workflowId)
          .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id))
          .slice(0, limit),
      listByStatus: (statuses) =>
        values(t.workflowRuns)
          .filter((r) => statuses.includes(r.status))
          .sort(byTime((r) => r.startedAt)),
      trim: (workflowId, keep) => {
        const ended = values(t.workflowRuns)
          .filter((r) => r.workflowId === workflowId && r.endedAt !== null)
          .sort((a, b) => b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id));
        const drop = ended.slice(keep);
        for (const run of drop) t.workflowRuns.delete(run.id);
        return drop.length;
      },
    },
    tx<T>(fn: () => T): T {
      const snapshot = copy(t);
      try {
        return fn();
      } catch (error) {
        t = snapshot;
        throw error;
      }
    },
  };
  return store;
}

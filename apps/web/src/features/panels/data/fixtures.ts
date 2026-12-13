import type { Routine, RoutineRun, RpcParams, RpcResult, TeamExchange } from "@kivobot/contracts";
import { RequestError } from "../../../client/socket";
import { useAppStore } from "../../../state/store";
import { nextRuns, scheduleText } from "../logic/schedule";
import { memoryTemplate } from "../logic/words";

// Fixture answers for routines.*, memory.*, and team.log, used only in dev with the fixture
// flag on, while the daemon still answers `not_implemented` (see source.ts). The data is
// kept in this browser's localStorage, so a change is still there after a reload. A change
// is put into the page's store the way the daemon's event would put it.

const KEY = "kivobot.fixtures.panels.v1";

const METHODS = [
  "routines.list",
  "routines.create",
  "routines.update",
  "routines.delete",
  "routines.runNow",
  "routines.history",
  "memory.get",
  "memory.set",
  "team.log",
] as const;

export type FixtureMethod = (typeof METHODS)[number];

export function isFixtureMethod(method: string): method is FixtureMethod {
  return (METHODS as readonly string[]).includes(method);
}

interface Saved {
  seeded: string[];
  routines: Routine[];
  history: Record<string, RoutineRun[]>;
  memory: Record<string, { content: string; updatedAt: string }>;
}

let memoryOnly: Saved | null = null;

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function load(): Saved {
  const raw = storage()?.getItem(KEY);
  if (raw) {
    try {
      return JSON.parse(raw) as Saved;
    } catch {
      // A broken entry starts over.
    }
  }
  memoryOnly ??= { seeded: [], routines: [], history: {}, memory: {} };
  return memoryOnly;
}

function save(data: Saved): void {
  memoryOnly = data;
  try {
    storage()?.setItem(KEY, JSON.stringify(data));
  } catch {
    // Storage full or off: the change lasts until the page reloads.
  }
}

/** For tests: forget every fixture change. */
export function resetPanelFixtures(): void {
  memoryOnly = null;
  try {
    storage()?.removeItem(KEY);
  } catch {
    // nothing to remove
  }
}

let counter = 0;
const newId = (prefix: string) =>
  `fx${prefix}${Date.now().toString(36)}${(counter++).toString(36)}`.slice(0, 40);

const iso = (ms: number) => new Date(ms).toISOString();

function timeZone(): string {
  return (
    useAppStore.getState().settings?.timeZone ??
    Intl.DateTimeFormat().resolvedOptions().timeZone ??
    "UTC"
  );
}

function withComputed(routine: Routine): Routine {
  const now = new Date();
  return {
    ...routine,
    scheduleText: scheduleText(routine.schedule),
    nextRunAt: routine.enabled ? (nextRuns(routine.schedule, now, 1)[0] ?? null) : null,
  };
}

/** Two routines and a short history for a bot the fixtures have not seen yet. */
function seed(data: Saved, botId: string): void {
  if (data.seeded.includes(botId)) return;
  data.seeded.push(botId);
  const tz = timeZone();
  const now = Date.now();
  const morning = withComputed({
    id: newId("r"),
    botId,
    name: "Morning summary",
    instruction: "Read what changed overnight and list what needs me today.",
    schedule: { kind: "cron", expr: "0 9 * * 1-5", tz },
    scheduleText: "",
    enabled: true,
    missedPolicy: "skip",
    nextRunAt: null,
    lastRunAt: iso(now - 26 * 3_600_000),
    lastRunStatus: "completed",
  });
  const weekly = withComputed({
    id: newId("r"),
    botId,
    name: "Weekly tidy-up",
    instruction: "Tidy the work log in your memory and drop entries older than a month.",
    schedule: { kind: "cron", expr: "30 17 * * 5", tz },
    scheduleText: "",
    enabled: false,
    missedPolicy: "run_once",
    nextRunAt: null,
    lastRunAt: null,
    lastRunStatus: null,
  });
  data.routines.push(morning, weekly);
  data.history[morning.id] = [0, 1, 2, 3].map((i) => {
    const fired = now - (26 + 24 * i) * 3_600_000;
    const skipped = i === 2;
    return {
      id: newId("h"),
      routineId: morning.id,
      runId: null,
      status: skipped ? "skipped" : "completed",
      firedAt: iso(fired),
      endedAt: skipped ? null : iso(fired + 95_000),
      note: skipped ? "The Mac was asleep." : null,
    } satisfies RoutineRun;
  });
  data.history[weekly.id] = [];
  const memKey = `bot:${botId}`;
  if (!data.memory[memKey]) {
    data.memory[memKey] = {
      content: memoryTemplate("bot").replace(
        "## Work log\n",
        "## Work log\n\n- Set up the morning summary routine.\n",
      ),
      updatedAt: iso(now - 3_600_000),
    };
  }
}

function fail(code: "not_found" | "invalid", message: string): never {
  throw new RequestError({ code, message });
}

function pushRoutine(routine: Routine): void {
  useAppStore.setState((s) => ({ routines: { ...s.routines, [routine.id]: routine } }));
}

function dropRoutine(id: string): void {
  useAppStore.setState((s) => {
    const { [id]: _gone, ...rest } = s.routines;
    return { routines: rest };
  });
}

function bumpMemory(key: string): void {
  useAppStore.setState((s) => ({
    memoryVersion: { ...s.memoryVersion, [key]: (s.memoryVersion[key] ?? 0) + 1 },
  }));
}

function routineById(data: Saved, id: string): Routine {
  const r = data.routines.find((x) => x.id === id);
  if (!r) fail("not_found", "That routine was not found.");
  return r;
}

function teamLog(botId: string): TeamExchange[] {
  const bots = Object.values(useAppStore.getState().bots);
  const other = bots.find((b) => b.id !== botId);
  if (!other) return [];
  const now = Date.now();
  return [
    {
      id: `fx-ex-1-${botId}`,
      fromBotId: botId,
      toBotId: other.id,
      text: "Can you check the open pull requests and tell me which ones are blocked?",
      reply: "Two are blocked: the login fix waits for review, and the docs change fails a test.",
      status: "answered",
      repliedLate: false,
      askedAt: iso(now - 50 * 60_000),
      answeredAt: iso(now - 47 * 60_000),
    },
    {
      id: `fx-ex-2-${botId}`,
      fromBotId: other.id,
      toBotId: botId,
      text: "What time zone does the owner use for meetings?",
      reply: null,
      status: "waiting",
      repliedLate: false,
      askedAt: iso(now - 4 * 60_000),
      answeredAt: null,
    },
  ];
}

type Handlers = { [M in FixtureMethod]: (p: RpcParams<M>) => RpcResult<M> };

const handlers: Handlers = {
  "routines.list": (p) => {
    const data = load();
    seed(data, p.botId);
    data.routines = data.routines.map(withComputed);
    save(data);
    return { routines: data.routines.filter((r) => r.botId === p.botId) };
  },
  "routines.create": (p) => {
    const data = load();
    const routine = withComputed({
      id: newId("r"),
      botId: p.botId,
      name: p.name.trim(),
      instruction: p.instruction,
      schedule: p.schedule,
      scheduleText: "",
      enabled: p.enabled ?? true,
      missedPolicy: p.missedPolicy ?? "skip",
      nextRunAt: null,
      lastRunAt: null,
      lastRunStatus: null,
    });
    data.routines.push(routine);
    data.history[routine.id] = [];
    save(data);
    pushRoutine(routine);
    return routine;
  },
  "routines.update": (p) => {
    const data = load();
    const { id, ...patch } = p;
    const changes = Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined));
    const next = withComputed({ ...routineById(data, id), ...changes } as Routine);
    data.routines = data.routines.map((r) => (r.id === id ? next : r));
    save(data);
    pushRoutine(next);
    return next;
  },
  "routines.delete": (p) => {
    const data = load();
    routineById(data, p.id);
    data.routines = data.routines.filter((r) => r.id !== p.id);
    delete data.history[p.id];
    save(data);
    dropRoutine(p.id);
    return { ok: true };
  },
  "routines.runNow": (p) => {
    const data = load();
    const routine = routineById(data, p.id);
    const now = Date.now();
    const run: RoutineRun = {
      id: newId("h"),
      routineId: routine.id,
      runId: null,
      status: "completed",
      firedAt: iso(now),
      endedAt: iso(now + 1000),
      note: null,
    };
    data.history[routine.id] = [run, ...(data.history[routine.id] ?? [])].slice(0, 10);
    const next = { ...routine, lastRunAt: run.firedAt, lastRunStatus: run.status };
    data.routines = data.routines.map((r) => (r.id === routine.id ? next : r));
    save(data);
    pushRoutine(next);
    return { ok: true };
  },
  "routines.history": (p) => {
    const data = load();
    routineById(data, p.routineId);
    return { runs: (data.history[p.routineId] ?? []).slice(0, 10) };
  },
  "memory.get": (p) => {
    const data = load();
    const key = p.scope === "user" ? "user" : `bot:${p.botId}`;
    if (p.scope === "bot" && p.botId) seed(data, p.botId);
    save(data);
    const file = data.memory[key];
    const bot = p.botId ? useAppStore.getState().bots[p.botId] : undefined;
    const path =
      p.scope === "user" ? "~/KivoBot/USER.md" : `~/KivoBot/bots/${bot?.slug ?? p.botId}/MEMORY.md`;
    return { content: file?.content ?? "", path, updatedAt: file?.updatedAt ?? null };
  },
  "memory.set": (p) => {
    const data = load();
    const key = p.scope === "user" ? "user" : `bot:${p.botId}`;
    const updatedAt = iso(Date.now());
    data.memory[key] = { content: p.content, updatedAt };
    save(data);
    bumpMemory(key);
    return { updatedAt };
  },
  "team.log": (p) => ({ exchanges: teamLog(p.botId) }),
};

export function fixtureCall<M extends FixtureMethod>(
  method: M,
  params: RpcParams<M>,
): RpcResult<M> {
  return (handlers[method] as (p: RpcParams<M>) => RpcResult<M>)(params);
}

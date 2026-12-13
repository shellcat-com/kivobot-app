// The reply quality harness (UI round 3 packets, T52).
//
//   bun run scripts/reply-quality/run.ts --pass <name> [--tasks 1,4,9] [--engines claude,codex]
//                                        [--phase all|answer|score] [--redo] [--rescore|--no-rescore]
//                                        [--mock] [--port 47630]
//
// It starts its own kivobotd on port 47620 (or --port) with a scratch data folder
// .kivobot-dev/reply-quality/<pass>-<yyyymmdd-hhmm>/, creates the answering bots "Quality
// Claude" and "Quality Codex" and two scorer bots, sends each task, scores each answer with
// the other engine, saves everything in .artifacts/t52/reply-quality/<pass>/, and writes the
// pass's table in docs/plans/m2/reply-quality.md. The daemon is stopped by pid at the end,
// also on error.
//
// --phase answer   only send the tasks; --phase score only score saved answers.
// --redo           send tasks again that already have a saved answer in this pass.
// --rescore        score a task that misses the bar once more (on by default, except for the
//                  baseline pass, which has no bar to meet).
// --mock           the mock engines stand in for both programs, to try the harness for free.

import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { join, relative } from "node:path";
import type {
  Bot,
  Connection,
  Item,
  ModelInfo,
  UsageSummary,
} from "../../packages/contracts/src/index";
import { type Client, pidAlive, ROOT, type ScratchDaemon, startDaemon } from "./daemon";
import { assertScratchDataDir, usageGuard } from "./policy";
import {
  type AnswerRecord,
  ENGINE_LABEL,
  ENGINES,
  type EngineId,
  emptyUsage,
  loadRecord,
  passDir,
  SCORER_FOR,
  type ScorerAttempt,
  saveRecord,
  sumUsage,
  type Usage,
} from "./record";
import { writeReport } from "./report";
import {
  combine,
  JSON_AGAIN,
  needsRescore,
  parseScoring,
  SCORER_PROMPT_PATH,
  type Scoring,
  scorerMessage,
  speedScore,
  taskScore,
} from "./score";
import {
  DEFAULT_QUESTION_ANSWER,
  fixtureTarget,
  type QualityTask,
  runOrder,
  TASKS,
  TIME_LIMIT_MS,
  TOOL_CALL_LIMIT,
  taskByNumber,
} from "./tasks";
import { duration, errorText, log, Turn } from "./turn";

const PORT = (() => {
  const raw = option("--port");
  if (raw === undefined) return 47620;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) {
    console.error("run: --port takes a port number from 1024 to 65535, such as --port 47630.");
    process.exit(2);
  }
  return port;
})();
const FIXTURES = join(import.meta.dir, "fixtures");
const PAGE_CHARS = 30_000;
const SCORER_TIME_LIMIT_MS = 8 * 60_000;

// ---- Arguments ----

function option(name: string): string | undefined {
  const at = process.argv.indexOf(name);
  return at > -1 ? process.argv[at + 1] : undefined;
}
function flag(name: string): boolean {
  return process.argv.includes(name);
}

const pass = option("--pass");
if (!pass || !/^[a-z0-9][a-z0-9-]{0,40}$/.test(pass)) {
  console.error("run: give --pass <name>, such as --pass baseline (lowercase letters, digits, -).");
  process.exit(2);
}
const taskNumbers = (option("--tasks") ?? TASKS.map((t) => t.n).join(","))
  .split(",")
  .map((s) => Number(s.trim()));
for (const n of taskNumbers) taskByNumber(n);
const engines = (option("--engines") ?? ENGINES.join(",")).split(",").map((s) => s.trim());
for (const e of engines) {
  if (!(ENGINES as readonly string[]).includes(e)) {
    console.error(`run: ${e} is not an engine. Use claude, codex, or both.`);
    process.exit(2);
  }
}
const answerEngines = engines as EngineId[];
const phase = option("--phase") ?? "all";
if (!["all", "answer", "score"].includes(phase)) {
  console.error("run: --phase is all, answer, or score.");
  process.exit(2);
}
const redo = flag("--redo");
/** Dev only: the mock connections stand in for Claude Code and Codex, to try the harness. */
const mock = flag("--mock");
const CONNECTION_ID: Record<EngineId, string> = mock
  ? { claude: "mock-a", codex: "mock-b" }
  : { claude: "claude", codex: "codex" };
const rescore = flag("--rescore") || (!flag("--no-rescore") && pass !== "baseline");

// ---- Small helpers ----

function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}

const URL_PATTERN = /https?:\/\/[^\s)\]}>"'`<|]+/g;

function urlsIn(text: string): string[] {
  return [...text.matchAll(URL_PATTERN)].map((m) => m[0].replace(/[.,;:!?*_]+$/, ""));
}

// ---- The bot's folder ----

function prepareFolder(dataDir: string, folder: string, task: QualityTask): void {
  // Only a folder inside the scratch data folder is ever emptied.
  assertScratchDataDir(folder, ROOT);
  if (relative(dataDir, folder).startsWith("..")) {
    throw new Error(`The bot's folder ${folder} is not inside ${dataDir}.`);
  }
  rmSync(folder, { recursive: true, force: true });
  mkdirSync(folder, { recursive: true });
  for (const f of task.fixtures) {
    const target = join(folder, fixtureTarget(f));
    mkdirSync(join(target, ".."), { recursive: true });
    cpSync(join(FIXTURES, f), target);
  }
}

function walk(dir: string, base = dir): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === ".git" || name.startsWith(".")) continue;
    const path = join(dir, name);
    const st = statSync(path);
    if (st.isDirectory()) out.push(...walk(path, base));
    else if (st.isFile()) out.push(relative(base, path));
  }
  return out.sort();
}

const TEXT_FILE = /\.(md|txt|csv|tsv|json|ts|js|py|html|svg|ics|yaml|yml|log)$/i;

/** Files the bot added or changed, compared with the task's fixture copies. */
function changedFiles(folder: string, task: QualityTask): AnswerRecord["files"] {
  const fixtures = new Map(task.fixtures.map((f) => [fixtureTarget(f), join(FIXTURES, f)]));
  const out: AnswerRecord["files"] = [];
  let budget = PAGE_CHARS;
  for (const rel of walk(folder)) {
    const path = join(folder, rel);
    const bytes = statSync(path).size;
    const fixture = fixtures.get(rel);
    if (fixture && readFileSync(fixture).equals(readFileSync(path))) continue;
    let text: string | null = null;
    if (TEXT_FILE.test(rel) && bytes < 2_000_000 && budget > 0) {
      text = readFileSync(path, "utf8").slice(0, budget);
      budget -= text.length;
    }
    out.push({ path: rel, bytes, text });
  }
  return out;
}

function pagesBlock(record: AnswerRecord): string {
  const parts: string[] = [];
  for (const page of record.pages) parts.push(`Shared page:\n${page}`);
  for (const f of record.files) {
    parts.push(
      f.text === null
        ? `File the bot wrote: ${f.path} (${f.bytes} bytes, not text)`
        : `File the bot wrote: ${f.path}\n${f.text}`,
    );
  }
  return parts.join("\n\n").slice(0, PAGE_CHARS);
}

// ---- Setting up ----

interface Lane {
  engine: EngineId;
  connection: Connection;
  defaultModel: string | null;
}

async function setupLane(client: Client, connection: Connection, engine: EngineId): Promise<Lane> {
  const { models } = await client.call<{ models: ModelInfo[] }>("connections.models", {
    connectionId: connection.id,
  });
  const def = models.find((m) => m.isDefault) ?? models.find((m) => !m.hidden) ?? null;
  return { engine, connection, defaultModel: def?.id ?? null };
}

async function createBot(
  client: Client,
  name: string,
  connection: Connection,
  mode: "auto_edit" | "read_only",
  avatar: Bot["avatar"],
): Promise<Bot> {
  const bot = await client.call<Bot>("bots.create", {
    name,
    avatar,
    connectionId: connection.id,
  });
  return client.call<Bot>("bots.update", {
    id: bot.id,
    permissionMode: mode,
    helpersAllowed: false,
    canAskTeam: false,
    allowedAppIds: [],
  });
}

async function freshConversation(client: Client, bot: Bot): Promise<void> {
  await client.call("bots.resetConversation", { id: bot.id });
  await client.call("memory.set", { scope: "bot", botId: bot.id, content: "" });
}

// ---- The usage guard ----

let stopReason: string | null = null;
let lastSummary: UsageSummary | null = null;

async function checkUsage(
  client: Client,
  ids: { claude: string; codex: string },
): Promise<boolean> {
  if (stopReason !== null) return false;
  lastSummary = await client.call<UsageSummary>("usage.summary", {});
  const verdict = usageGuard(lastSummary, ids);
  if (!verdict.ok) {
    stopReason = verdict.reason;
    log(`run: stopping the pass: ${verdict.reason}.`);
    return false;
  }
  return true;
}

// ---- Answering ----

async function answerTask(
  client: Client,
  lane: Lane,
  bot: Bot,
  dataDir: string,
  task: QualityTask,
): Promise<AnswerRecord> {
  const folder = bot.workspacePath;
  if (task.follows === undefined) {
    await client.call("memory.set", { scope: "user", content: "" });
    await freshConversation(client, bot);
    prepareFolder(dataDir, folder, task);
  }
  const label = `Task ${task.n} on ${ENGINE_LABEL[lane.engine]}`;
  const startedAt = new Date().toISOString();
  log(`${label}: sending`);
  const turn = new Turn(client, {
    bot,
    folder,
    timeLimitMs: TIME_LIMIT_MS[task.size],
    toolLimit: TOOL_CALL_LIMIT,
    label,
    questionAnswer: task.answer ?? DEFAULT_QUESTION_ANSWER,
    denyAllCards: false,
  });
  try {
    await turn.send(task.message);
    // Task 8: when the bot asked in the chat instead of on a card, the answer goes in the chat.
    if (task.answer && turn.state.questions.length === 0 && turn.state.stoppedBy === null) {
      log(`${label}: answering the question in the chat`);
      turn.state.questions.push({ text: "(asked in the chat)", answer: task.answer, via: "chat" });
      await turn.send(task.answer);
    }
    const totalMs = Date.now() - turn.state.startedAt;
    const items = await turn.items();
    // When the user answered in the chat (task 8), a line marks where that answer came, so the
    // scorer reads the bot's messages in order.
    const reply = turn.state.runIds
      .map((runId, at) => {
        const text = items
          .filter((i): i is Extract<Item, { kind: "bot_message" }> => i.kind === "bot_message")
          .filter((i) => i.runId === runId)
          .map((i) => i.text.trim())
          .filter((t) => t.length > 0)
          .join("\n\n");
        return at === 0 ? text : `[The user replied: "${task.answer ?? ""}"]\n\n${text}`;
      })
      .join("\n\n");
    const tools = items
      .filter((i): i is Extract<Item, { kind: "tool_call" }> => i.kind === "tool_call")
      .map((i) => ({
        kind: i.toolKind,
        title: i.title,
        status: i.status,
        input: i.input,
        output: i.output,
      }));
    const sources = new Set<string>();
    for (const t of tools) {
      if (["web_fetch", "web_search", "browser", "mcp", "other"].includes(t.kind)) {
        for (const u of urlsIn(`${JSON.stringify(t.input ?? "")} ${t.output ?? ""}`))
          sources.add(u);
      }
    }
    for (const u of urlsIn(reply)) sources.add(u);
    const record: AnswerRecord = {
      pass: pass as string,
      engine: lane.engine,
      model: turn.runNotes().find((r) => r.model)?.model ?? lane.defaultModel,
      task: task.n,
      kind: task.kind,
      size: task.size,
      message: task.message,
      startedAt,
      reply,
      pages: [],
      files: changedFiles(folder, task),
      tools: tools.map(({ kind, title, status }) => ({ kind, title, status })),
      sources: [...sources].slice(0, 50),
      questions: turn.state.questions,
      extraQuestions: turn.state.extraQuestions,
      approvals: turn.state.approvals,
      timings: {
        firstTokenMs:
          turn.state.firstTokenAt === null ? null : turn.state.firstTokenAt - turn.state.startedAt,
        totalMs,
      },
      stoppedBy: turn.state.stoppedBy,
      runs: turn.runNotes(),
      usage: turn.usage(),
    };
    log(
      `${label}: done in ${duration(totalMs)}, ${record.tools.length} tool calls, ${record.reply.length} characters${record.stoppedBy ? `, stopped by the ${record.stoppedBy} limit` : ""}`,
    );
    return record;
  } finally {
    turn.close();
  }
}

async function answerLane(
  client: Client,
  lane: Lane,
  bot: Bot,
  dataDir: string,
  ids: { claude: string; codex: string },
): Promise<void> {
  const wanted = TASKS.filter((t) => taskNumbers.includes(t.n));
  const todo = wanted.filter(
    (t) => redo || loadRecord(ROOT, pass as string, lane.engine, t.n) === null,
  );
  // Task 7 follows task 5 in the same chat, so it never runs without it.
  if (todo.some((t) => t.n === 7) && !todo.some((t) => t.n === 5)) todo.push(taskByNumber(5));
  for (const task of runOrder(todo)) {
    if (!(await checkUsage(client, ids))) return;
    try {
      const record = await answerTask(client, lane, bot, dataDir, task);
      saveRecord(ROOT, record);
    } catch (error) {
      log(`Task ${task.n} on ${ENGINE_LABEL[lane.engine]}: failed: ${errorText(error)}`);
      await client.call("chat.stop", { botId: bot.id }).catch(() => undefined);
      await Bun.sleep(3_000);
    }
  }
}

// ---- Scoring ----

async function scoreOnce(
  client: Client,
  scorer: Bot,
  scorerLane: Lane,
  record: AnswerRecord,
  prompt: string,
): Promise<ScorerAttempt> {
  const task = taskByNumber(record.task);
  await freshConversation(client, scorer);
  const label = `Scoring task ${task.n} of ${ENGINE_LABEL[record.engine]}`;
  const turn = new Turn(client, {
    bot: scorer,
    folder: scorer.workspacePath,
    timeLimitMs: SCORER_TIME_LIMIT_MS,
    toolLimit: null,
    label,
    questionAnswer: DEFAULT_QUESTION_ANSWER,
    denyAllCards: true,
  });
  const replies: string[] = [];
  const lastReply = async (): Promise<string> => {
    const items = await turn.items();
    const ids = turn.state.runIds;
    const lastRun = ids[ids.length - 1];
    return items
      .filter((i) => i.kind === "bot_message" && i.runId === lastRun)
      .map((i) => (i.kind === "bot_message" ? i.text : ""))
      .join("\n");
  };
  try {
    const message = scorerMessage(prompt, {
      task: task.forScorer ?? task.message,
      good: task.good,
      answer: record.reply,
      pages: pagesBlock(record),
      tools: record.tools.map(
        (t) => `${t.kind}: ${t.title}${t.status === "completed" ? "" : ` (${t.status})`}`,
      ),
      sources: record.sources,
    });
    await turn.send(message);
    replies.push(await lastReply());
    let scoring: Scoring | null = parseScoring(replies[0] ?? "");
    if (scoring === null && turn.state.stoppedBy === null) {
      log(`${label}: the reply was not JSON; asking once more`);
      await turn.send(JSON_AGAIN);
      replies.push(await lastReply());
      scoring = parseScoring(replies[1] ?? "");
    }
    return {
      at: new Date().toISOString(),
      scorerEngine: scorerLane.engine,
      scorerModel: turn.runNotes().find((r) => r.model)?.model ?? scorerLane.defaultModel,
      replies,
      scoring,
      usage: turn.usage(),
    };
  } finally {
    turn.close();
  }
}

function baselineScore(engine: EngineId, task: number): number | null {
  if (pass === "baseline") return null;
  return loadRecord(ROOT, "baseline", engine, task)?.score?.task ?? null;
}

function finishScore(record: AnswerRecord): void {
  const scorings = record.scorer?.scorings ?? [];
  if (scorings.length === 0) return;
  const speed = speedScore(record.timings.totalMs / 1000, record.size, record.stoppedBy !== null);
  const values = combine(scorings, speed);
  record.score = { values, task: taskScore(values), speed };
}

async function scoreLane(
  client: Client,
  answerEngine: EngineId,
  scorer: Bot,
  scorerLane: Lane,
  ids: { claude: string; codex: string },
): Promise<void> {
  const prompt = readFileSync(SCORER_PROMPT_PATH, "utf8");
  const queue: number[] = [];
  for (const n of taskNumbers) {
    const record = loadRecord(ROOT, pass as string, answerEngine, n);
    if (!record) continue;
    const scorings = record.scorer?.scorings ?? [];
    const speed = speedScore(record.timings.totalMs / 1000, record.size, record.stoppedBy !== null);
    if (scorings.length === 0) queue.push(n);
    else if (rescore && needsRescore(scorings, speed, baselineScore(answerEngine, n)))
      queue.push(n);
  }
  // A failed scoring goes to the back of the queue and is tried again, at most twice more.
  const failures = new Map<number, number>();
  while (queue.length > 0) {
    const n = queue.shift() as number;
    if (!(await checkUsage(client, ids))) return;
    const record = loadRecord(ROOT, pass as string, answerEngine, n);
    if (!record) continue;
    record.scorer ??= { attempts: [], scorings: [], failedScorings: 0 };
    let attempt: ScorerAttempt;
    try {
      attempt = await scoreOnce(client, scorer, scorerLane, record, prompt);
    } catch (error) {
      log(`Scoring task ${n} of ${ENGINE_LABEL[answerEngine]}: failed: ${errorText(error)}`);
      await client.call("chat.stop", { botId: scorer.id }).catch(() => undefined);
      await Bun.sleep(3_000);
      attempt = {
        at: new Date().toISOString(),
        scorerEngine: scorerLane.engine,
        scorerModel: scorerLane.defaultModel,
        replies: [],
        scoring: null,
        usage: emptyUsage(),
      };
    }
    record.scorer.attempts.push(attempt);
    if (attempt.scoring) {
      record.scorer.scorings.push(attempt.scoring);
      finishScore(record);
      saveRecord(ROOT, record);
      const speed = record.score?.speed ?? 1;
      log(
        `Scoring task ${n} of ${ENGINE_LABEL[answerEngine]}: ${record.score?.task.toFixed(1)} (${record.scorer.scorings.length} scoring${record.scorer.scorings.length > 1 ? "s" : ""})`,
      );
      if (rescore && needsRescore(record.scorer.scorings, speed, baselineScore(answerEngine, n))) {
        log(
          `Scoring task ${n} of ${ENGINE_LABEL[answerEngine]}: misses the bar; scoring once more`,
        );
        queue.push(n);
      }
    } else {
      record.scorer.failedScorings += 1;
      saveRecord(ROOT, record);
      const tries = (failures.get(n) ?? 0) + 1;
      failures.set(n, tries);
      if (tries < 3) queue.push(n);
      else
        log(`Scoring task ${n} of ${ENGINE_LABEL[answerEngine]}: no valid scoring after 3 tries`);
    }
  }
}

// ---- Main ----

async function main(): Promise<number> {
  const started = Date.now();
  const dataDir = assertScratchDataDir(
    join(ROOT, ".kivobot-dev", "reply-quality", `${pass}-${stamp()}`),
    ROOT,
  );
  const workspaceDir = join(dataDir, "workspaces");
  mkdirSync(workspaceDir, { recursive: true });
  mkdirSync(passDir(ROOT, pass as string), { recursive: true });
  log(`run: pass ${pass}, tasks ${taskNumbers.join(",")}, engines ${answerEngines.join(",")}`);
  log(`run: data folder ${relative(ROOT, dataDir)}`);

  let daemon: ScratchDaemon | null = null;
  try {
    daemon = await startDaemon({
      dataDir,
      workspaceDir,
      port: PORT,
      mock,
      logFile: join(passDir(ROOT, pass as string), `daemon-${stamp()}.log`),
    });
    log(`run: daemon started, pid ${daemon.pid}`);
    const client = daemon.client;

    const { connections } = await client.call<{ connections: Connection[] }>(
      "connections.refresh",
      {},
    );
    const needed = new Set<EngineId>();
    for (const e of answerEngines) {
      if (phase !== "score") needed.add(e);
      if (phase !== "answer") needed.add(SCORER_FOR[e]);
    }
    const lanes = new Map<EngineId, Lane>();
    for (const engine of needed) {
      const c = connections.find((x) => x.id === CONNECTION_ID[engine]);
      if (!c?.enabled || !(c.state === "connected" || c.state === "untested_version")) {
        log(
          `run: ${ENGINE_LABEL[engine]} is not ready (${c?.state ?? "missing"}). Nothing was run.`,
        );
        return 3;
      }
      const lane = await setupLane(client, c, engine);
      lanes.set(engine, lane);
      log(
        `run: ${ENGINE_LABEL[engine]} ${c.version ?? ""}, default model ${lane.defaultModel ?? "unknown"}`,
      );
    }
    const ids = CONNECTION_ID;
    if (!(await checkUsage(client, ids))) return 4;

    if (phase !== "score") {
      const bots = new Map<EngineId, Bot>();
      for (const engine of answerEngines) {
        const lane = lanes.get(engine) as Lane;
        bots.set(
          engine,
          await createBot(
            client,
            `Quality ${engine === "claude" ? "Claude" : "Codex"}`,
            lane.connection,
            "auto_edit",
            {
              shape: engine === "claude" ? "crane" : "fox",
              color: engine === "claude" ? "teal" : "indigo",
            },
          ),
        );
      }
      await Promise.all(
        answerEngines.map((engine) =>
          answerLane(client, lanes.get(engine) as Lane, bots.get(engine) as Bot, dataDir, ids),
        ),
      );
    }

    if (phase !== "answer" && stopReason === null) {
      const scorers = new Map<EngineId, Bot>();
      for (const engine of answerEngines) {
        const scorerEngine = SCORER_FOR[engine];
        const lane = lanes.get(scorerEngine) as Lane;
        scorers.set(
          engine,
          await createBot(
            client,
            `Quality Scorer ${scorerEngine === "claude" ? "Claude" : "Codex"}`,
            lane.connection,
            "read_only",
            { shape: "gem", color: "slate" },
          ),
        );
      }
      await Promise.all(
        answerEngines.map((engine) =>
          scoreLane(
            client,
            engine,
            scorers.get(engine) as Bot,
            lanes.get(SCORER_FOR[engine]) as Lane,
            ids,
          ),
        ),
      );
    }

    if (lastSummary === null || stopReason === null) {
      lastSummary = await client.call<UsageSummary>("usage.summary", {}).catch(() => lastSummary);
    }
    return stopReason === null ? 0 : 5;
  } catch (error) {
    log(`run: failed: ${errorText(error)}`);
    return 1;
  } finally {
    const pid = daemon?.pid ?? null;
    await daemon?.stop();
    if (pid !== null)
      log(`run: daemon pid ${pid} ${pidAlive(pid) ? "is STILL running" : "is gone"}`);
    printTotals(Date.now() - started);
    if (mock) {
      // A mock pass is only a try of the harness, so it stays out of the report.
      log(`run: mock pass; the records are in ${relative(ROOT, passDir(ROOT, pass as string))}`);
    } else {
      try {
        const path = writeReport(ROOT, pass as string, lastSummary);
        log(`run: report written to ${relative(ROOT, path)}`);
      } catch (error) {
        log(`run: could not write the report: ${errorText(error)}`);
      }
    }
  }
}

function printTotals(ms: number): void {
  const answers: Usage[] = [];
  const scorings: Usage[] = [];
  for (const engine of ENGINES) {
    for (const t of TASKS) {
      const r = loadRecord(ROOT, pass as string, engine, t.n);
      if (!r) continue;
      answers.push(r.usage);
      for (const a of r.scorer?.attempts ?? []) scorings.push(a.usage);
    }
  }
  const a = sumUsage(answers);
  const s = sumUsage(scorings);
  const cost = (u: Usage) => (u.costUsd === null ? "no cost reported" : `$${u.costUsd.toFixed(2)}`);
  log(
    `run: answers so far: ${a.runs} runs, ${a.inputTokens} input and ${a.outputTokens} output tokens, ${cost(a)}`,
  );
  log(
    `run: scorings so far: ${s.runs} runs, ${s.inputTokens} input and ${s.outputTokens} output tokens, ${cost(s)}`,
  );
  log(`run: this invocation took ${duration(ms)}${stopReason ? `; stopped: ${stopReason}` : ""}`);
}

process.exit(await main());

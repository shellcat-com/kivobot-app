// What the harness saves for one task on one engine, in
// .artifacts/t52/reply-quality/<pass>/<engine>/<task>.json, and how it reads it back.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CriterionValues, Scoring } from "./score";
import type { TaskSize } from "./tasks";

export const ENGINES = ["claude", "codex"] as const;
export type EngineId = (typeof ENGINES)[number];

export const ENGINE_LABEL: Record<EngineId, string> = { claude: "Claude Code", codex: "Codex" };

/** The engine that scores the other one's answers, so no model scores itself. */
export const SCORER_FOR: Record<EngineId, EngineId> = { claude: "codex", codex: "claude" };

export interface Usage {
  runs: number;
  inputTokens: number;
  outputTokens: number;
  /** null when no run reported a cost. */
  costUsd: number | null;
}

export interface RunNote {
  id: string;
  status: string;
  error: string | null;
  model: string | null;
  usage: { inputTokens?: number; outputTokens?: number; costUsd?: number } | null;
}

export interface ScorerAttempt {
  at: string;
  scorerEngine: EngineId;
  scorerModel: string | null;
  /** The scorer's raw replies: the first, and the one after "JSON only" when it was needed. */
  replies: string[];
  scoring: Scoring | null;
  usage: Usage;
}

export interface AnswerRecord {
  pass: string;
  engine: EngineId;
  model: string | null;
  task: number;
  kind: string;
  size: TaskSize;
  message: string;
  startedAt: string;
  /** Every bot message of the task's runs, in order, as the user reads them in the chat. */
  reply: string;
  /** Shared pages (T50). Empty until bots can share pages. Cut at 30,000 characters. */
  pages: string[];
  /** Files the bot added or changed in its folder, as text, cut at 30,000 characters in all. */
  files: Array<{ path: string; bytes: number; text: string | null }>;
  tools: Array<{ kind: string; title: string; status: string }>;
  sources: string[];
  questions: Array<{ text: string; answer: string; via: "card" | "chat" }>;
  /** Question cards answered with "Use your best judgement." */
  extraQuestions: number;
  approvals: Array<{ toolKind: string; detail: string; decision: string; reason: string }>;
  timings: { firstTokenMs: number | null; totalMs: number };
  /** Set when the harness stopped the task: the time limit or the tool call limit. */
  stoppedBy: "time" | "tools" | null;
  runs: RunNote[];
  usage: Usage;
  scorer?: {
    attempts: ScorerAttempt[];
    /** The scorings that count: one, or two after a rescore. */
    scorings: Scoring[];
    failedScorings: number;
  };
  score?: { values: CriterionValues; task: number; speed: number };
}

export function emptyUsage(): Usage {
  return { runs: 0, inputTokens: 0, outputTokens: 0, costUsd: null };
}

export function addUsage(into: Usage, run: RunNote["usage"]): void {
  into.runs += 1;
  into.inputTokens += run?.inputTokens ?? 0;
  into.outputTokens += run?.outputTokens ?? 0;
  if (run?.costUsd !== undefined) into.costUsd = (into.costUsd ?? 0) + run.costUsd;
}

export function sumUsage(list: Usage[]): Usage {
  const out = emptyUsage();
  for (const u of list) {
    out.runs += u.runs;
    out.inputTokens += u.inputTokens;
    out.outputTokens += u.outputTokens;
    if (u.costUsd !== null) out.costUsd = (out.costUsd ?? 0) + u.costUsd;
  }
  return out;
}

export function passDir(root: string, pass: string): string {
  return join(root, ".artifacts", "t52", "reply-quality", pass);
}

export function recordPath(root: string, pass: string, engine: EngineId, task: number): string {
  return join(passDir(root, pass), engine, `${task}.json`);
}

export function saveRecord(root: string, record: AnswerRecord): void {
  const path = recordPath(root, record.pass, record.engine, record.task);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
}

export function loadRecord(
  root: string,
  pass: string,
  engine: EngineId,
  task: number,
): AnswerRecord | null {
  const path = recordPath(root, pass, engine, task);
  if (!existsSync(path)) return null;
  return JSON.parse(readFileSync(path, "utf8")) as AnswerRecord;
}

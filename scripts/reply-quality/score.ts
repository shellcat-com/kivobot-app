// The scorer's side of the reply quality test: the message a scorer bot reads, the parsing of
// its reply, the speed bands, a task's score, and the pass bar.

import { join } from "node:path";
import type { TaskSize } from "./tasks";

export const JUDGED = [
  "correct",
  "useful",
  "structure",
  "length",
  "sources",
  "tools",
  "question",
] as const;
export type JudgedCriterion = (typeof JUDGED)[number];
export const CRITERIA = [...JUDGED, "speed"] as const;
export type Criterion = (typeof CRITERIA)[number];

/** One scorer's marks. `sources` may be "n/a"; every other mark is 1 to 5. */
export type Marks = Record<Exclude<JudgedCriterion, "sources">, number> & {
  sources: number | "n/a";
};
export interface Scoring extends Marks {
  notes: string;
}

// ---- The message to the scorer ----

export const SCORER_PROMPT_PATH = join(import.meta.dir, "scorer-prompt.md");

export interface ScorerInput {
  task: string;
  good: string;
  answer: string;
  pages: string;
  tools: string[];
  sources: string[];
}

function block(tag: string, body: string): string {
  return `<${tag}>\n${body.trim().length > 0 ? body.trim() : "(none)"}\n</${tag}>`;
}

/** The prompt and rubric, then the task, note, answer, pages, tools, and sources. No timings. */
export function scorerMessage(prompt: string, input: ScorerInput): string {
  return [
    prompt.trim(),
    block("task", input.task),
    block("good_answer", input.good),
    block("answer", input.answer),
    block("pages", input.pages),
    block("tools", input.tools.join("\n")),
    block("sources", input.sources.join("\n")),
  ].join("\n\n");
}

export const JSON_AGAIN =
  'That reply was not valid JSON. Return only the JSON object, in this shape and with no other text: {"correct":n,"useful":n,"structure":n,"length":n,"sources":n|"n/a","tools":n,"question":n,"notes":"..."}';

// ---- Parsing the scorer's reply ----

function mark(value: unknown): number | null {
  const n = typeof value === "string" && /^\d$/.test(value.trim()) ? Number(value) : value;
  return typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 5 ? n : null;
}

function fromObject(value: unknown): Scoring | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const o = value as Record<string, unknown>;
  const out: Partial<Record<JudgedCriterion, number | "n/a">> = {};
  for (const c of JUDGED) {
    const raw = o[c];
    if (c === "sources" && typeof raw === "string" && raw.trim().toLowerCase() === "n/a") {
      out.sources = "n/a";
      continue;
    }
    const m = mark(raw);
    if (m === null) return null;
    out[c] = m;
  }
  const notes = typeof o.notes === "string" ? o.notes.trim() : "";
  return { ...(out as Marks), notes };
}

/** Each `{...}` span in the text whose braces balance, outside strings. */
function objectSpans(text: string): string[] {
  const spans: string[] = [];
  for (let start = text.indexOf("{"); start !== -1; start = text.indexOf("{", start + 1)) {
    let depth = 0;
    let inString = false;
    for (let i = start; i < text.length; i++) {
      const ch = text[i];
      if (inString) {
        if (ch === "\\") i++;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === "{") depth++;
      else if (ch === "}" && --depth === 0) {
        spans.push(text.slice(start, i + 1));
        break;
      }
    }
  }
  return spans;
}

/**
 * The scoring in a scorer's reply, or null when there is none. JSON with text around it, or in
 * a code fence, still counts: the first object with every criterion is taken.
 */
export function parseScoring(text: string): Scoring | null {
  for (const span of objectSpans(text)) {
    try {
      const scoring = fromObject(JSON.parse(span));
      if (scoring) return scoring;
    } catch {
      // Not JSON. Try the next span.
    }
  }
  return null;
}

// ---- Speed ----

export const SPEED_BUDGET_S: Record<TaskSize, number> = { short: 60, medium: 180, long: 480 };

/** 5 within the budget, 4 within 1.5 times, 3 within 2, 2 within 3, else 1. Stopped is 1. */
export function speedScore(seconds: number, size: TaskSize, stoppedByLimit: boolean): number {
  if (stoppedByLimit) return 1;
  const budget = SPEED_BUDGET_S[size];
  if (seconds <= budget) return 5;
  if (seconds <= budget * 1.5) return 4;
  if (seconds <= budget * 2) return 3;
  if (seconds <= budget * 3) return 2;
  return 1;
}

// ---- A task's score ----

export type CriterionValues = Record<Criterion, number | "n/a">;

/** The criteria of one or two scorings, averaged mark by mark, plus speed. */
export function combine(scorings: Marks[], speed: number): CriterionValues {
  if (scorings.length === 0) throw new Error("combine needs at least one scoring");
  const out = { speed } as CriterionValues;
  for (const c of JUDGED) {
    const values = scorings.map((s) => s[c]).filter((v): v is number => v !== "n/a");
    // A criterion one scorer marks n/a and the other scores keeps the score.
    out[c] = values.length === 0 ? "n/a" : values.reduce((a, b) => a + b, 0) / values.length;
  }
  return out;
}

/** The mean of the applicable criteria, to one decimal. */
export function taskScore(values: CriterionValues): number {
  const numbers = CRITERIA.map((c) => values[c]).filter((v): v is number => v !== "n/a");
  const mean = numbers.reduce((a, b) => a + b, 0) / numbers.length;
  return Math.round(mean * 10) / 10;
}

// ---- The pass bar ----

export const BAR = { taskScore: 4.0, criterionFloor: 3 } as const;

export interface BarResult {
  met: boolean;
  reasons: string[];
}

/**
 * The bar for one task on one engine: a score of at least 4.0, no criterion below 3, and not
 * lower than the baseline's score. `baseline` is null on the baseline pass itself.
 */
export function meetsBar(values: CriterionValues, baseline: number | null): BarResult {
  const score = taskScore(values);
  const reasons: string[] = [];
  if (score < BAR.taskScore) reasons.push(`score ${score.toFixed(1)} is below 4.0`);
  for (const c of CRITERIA) {
    const v = values[c];
    if (v !== "n/a" && v < BAR.criterionFloor) reasons.push(`${c} is ${formatMark(v)}`);
  }
  if (baseline !== null && score < baseline) {
    reasons.push(`score ${score.toFixed(1)} is below the baseline's ${baseline.toFixed(1)}`);
  }
  return { met: reasons.length === 0, reasons };
}

/**
 * The rescore rule: a task that misses the bar on its first scoring is scored once more by a
 * fresh scorer conversation, and the mean of the two counts. A second scoring is never asked
 * for twice.
 */
export function needsRescore(scorings: Marks[], speed: number, baseline: number | null): boolean {
  return scorings.length === 1 && !meetsBar(combine(scorings, speed), baseline).met;
}

export function formatMark(v: number | "n/a"): string {
  if (v === "n/a") return "n/a";
  return Number.isInteger(v) ? String(v) : v.toFixed(1);
}

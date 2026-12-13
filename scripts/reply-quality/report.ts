// Writes one pass's results into docs/plans/m2/reply-quality.md, between the markers
// <!-- reply-quality:<pass>:start --> and <!-- reply-quality:<pass>:end -->. Text outside the
// markers is ours and is kept.
//
//   bun run scripts/reply-quality/report.ts --pass <name>

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { UsageSummary } from "../../packages/contracts/src/index";
import {
  type AnswerRecord,
  ENGINE_LABEL,
  ENGINES,
  type EngineId,
  loadRecord,
  passDir,
  sumUsage,
  type Usage,
} from "./record";
import { CRITERIA, formatMark, meetsBar } from "./score";
import { TASKS } from "./tasks";

export const REPORT_PATH = ["docs", "plans", "m2", "reply-quality.md"];

function commit(root: string): string {
  try {
    const out = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], { cwd: root });
    return out.exitCode === 0 ? out.stdout.toString().trim() : "unknown";
  } catch {
    return "unknown";
  }
}

function money(u: Usage): string {
  return u.costUsd === null ? "no cost reported" : `$${u.costUsd.toFixed(2)} reported`;
}

function usageLine(u: Usage): string {
  return `${u.runs} runs, ${u.inputTokens.toLocaleString("en-US")} input and ${u.outputTokens.toLocaleString("en-US")} output tokens, ${money(u)}`;
}

function seconds(ms: number): string {
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s} s`;
}

function limitsLine(summary: UsageSummary | null): string {
  if (!summary) return "not read";
  const parts: string[] = [];
  for (const c of summary.connections) {
    if (c.connectionId !== "claude" && c.connectionId !== "codex") continue;
    const label = ENGINE_LABEL[c.connectionId as EngineId];
    if (!c.limits) {
      parts.push(`${label}: none reported`);
      continue;
    }
    const windows = c.limits.windows
      .map((w) => {
        const name =
          w.windowMinutes === 300
            ? "5-hour"
            : w.windowMinutes === 10_080
              ? "weekly"
              : `${w.windowMinutes ?? "?"}-minute`;
        return `${name} ${Math.round(w.usedPercent)} %`;
      })
      .join(", ");
    parts.push(`${label}: ${c.limits.state}${windows ? ` (${windows})` : ""}`);
  }
  return parts.length > 0 ? parts.join("; ") : "none reported";
}

/** The generated part of the report for one pass. */
export function passSection(
  root: string,
  pass: string,
  summary: UsageSummary | null,
  load = loadRecord,
): string {
  const records: AnswerRecord[] = [];
  for (const t of TASKS) {
    for (const e of ENGINES) {
      const r = load(root, pass, e, t.n);
      if (r) records.push(r);
    }
  }
  const dates = records.map((r) => r.startedAt).sort();
  const answerModels = new Map<EngineId, Set<string>>();
  const scorerModels = new Map<EngineId, Set<string>>();
  for (const r of records) {
    if (!answerModels.has(r.engine)) answerModels.set(r.engine, new Set());
    answerModels.get(r.engine)?.add(r.model ?? "default");
    for (const a of r.scorer?.attempts ?? []) {
      if (!scorerModels.has(a.scorerEngine)) scorerModels.set(a.scorerEngine, new Set());
      scorerModels.get(a.scorerEngine)?.add(a.scorerModel ?? "default");
    }
  }
  const models = (m: Map<EngineId, Set<string>>) =>
    [...m.entries()].map(([e, s]) => `${ENGINE_LABEL[e]} (${[...s].join(", ")})`).join("; ") ||
    "none yet";
  const answers = sumUsage(records.map((r) => r.usage));
  const scorings = sumUsage(records.flatMap((r) => (r.scorer?.attempts ?? []).map((a) => a.usage)));
  const answerTime = records.reduce((s, r) => s + r.timings.totalMs, 0);

  const lines: string[] = [];
  lines.push(
    `- Run: ${dates[0]?.slice(0, 10) ?? "not yet"}${dates.length > 1 ? ` to ${dates[dates.length - 1]?.slice(0, 10)}` : ""}, on commit \`${commit(root)}\`.`,
  );
  lines.push(`- Answering: ${models(answerModels)}. Scoring: ${models(scorerModels)}.`);
  lines.push(`- Answers: ${usageLine(answers)}; ${seconds(answerTime)} of answering in all.`);
  lines.push(`- Scorings: ${usageLine(scorings)}.`);
  lines.push(`- Limits after the pass: ${limitsLine(summary)}.`);
  lines.push(
    `- Rows: ${records.filter((r) => r.score).length} of ${TASKS.length * ENGINES.length} scored.`,
  );
  lines.push("");

  const header = [
    "Task",
    "Engine",
    ...CRITERIA.map((c) => c[0]?.toUpperCase() + c.slice(1)),
    "Score",
    "Time",
    "vs baseline",
  ];
  lines.push(`| ${header.join(" | ")} |`);
  lines.push(`|${header.map(() => "---").join("|")}|`);
  for (const t of TASKS) {
    for (const e of ENGINES) {
      const r = records.find((x) => x.task === t.n && x.engine === e);
      const cells: string[] = [`${t.n}. ${t.kind}`, ENGINE_LABEL[e]];
      if (!r?.score) {
        cells.push(...CRITERIA.map(() => "—"), "—", r ? seconds(r.timings.totalMs) : "—", "—");
      } else {
        cells.push(...CRITERIA.map((c) => formatMark(r.score?.values[c] ?? "n/a")));
        cells.push(r.score.task.toFixed(1));
        cells.push(
          `${seconds(r.timings.totalMs)}${r.stoppedBy ? ` (stopped: ${r.stoppedBy})` : ""}`,
        );
        const base = pass === "baseline" ? null : load(root, "baseline", e, t.n)?.score?.task;
        cells.push(
          base === null || base === undefined
            ? "—"
            : `${r.score.task - base >= 0 ? "+" : ""}${(r.score.task - base).toFixed(1)}`,
        );
      }
      lines.push(`| ${cells.join(" | ")} |`);
    }
  }
  lines.push("");

  const scored = records.filter((r) => r.score);
  if (scored.length > 0) {
    const met = scored.filter((r) => {
      const base =
        pass === "baseline"
          ? null
          : (load(root, "baseline", r.engine, r.task)?.score?.task ?? null);
      return r.score && meetsBar(r.score.values, base).met;
    });
    lines.push(
      `Meets the bar (4.0, no criterion below 3${pass === "baseline" ? "" : ", not below the baseline"}): ${met.length} of ${scored.length} rows.`,
    );
    lines.push("");
  }

  const odd: string[] = [];
  for (const r of records) {
    const where = `Task ${r.task} on ${ENGINE_LABEL[r.engine]}`;
    if (r.stoppedBy) odd.push(`${where}: stopped by the ${r.stoppedBy} limit.`);
    if (r.extraQuestions > 0)
      odd.push(
        `${where}: ${r.extraQuestions} extra question card(s) answered "Use your best judgement."`,
      );
    const denied = r.approvals.filter((a) => a.decision === "deny");
    if (denied.length > 0)
      odd.push(
        `${where}: ${denied.length} approval(s) denied (${[...new Set(denied.map((d) => d.reason))].join("; ")}).`,
      );
    const failed = r.runs.filter((x) => x.status !== "completed");
    for (const f of failed)
      odd.push(`${where}: a run ended ${f.status}${f.error ? ` (${f.error})` : ""}.`);
    if ((r.scorer?.failedScorings ?? 0) > 0)
      odd.push(`${where}: ${r.scorer?.failedScorings} scoring(s) failed and were tried again.`);
    if ((r.scorer?.scorings.length ?? 0) > 1) odd.push(`${where}: scored twice; the mean counts.`);
  }
  if (odd.length > 0) {
    lines.push("Limits hit and other events:");
    lines.push("");
    for (const o of odd) lines.push(`- ${o}`);
    lines.push("");
  }

  lines.push("<details><summary>The scorers' own notes</summary>");
  lines.push("");
  for (const r of records) {
    for (const s of r.scorer?.scorings ?? []) {
      lines.push(`- Task ${r.task}, ${ENGINE_LABEL[r.engine]}: ${s.notes.replace(/\s+/g, " ")}`);
    }
  }
  lines.push("");
  lines.push("</details>");
  // The report is committed, so it names no user: the home folder is written as ~.
  return lines.join("\n").replaceAll(homedir(), "~");
}

const SKELETON = `# Reply quality

How well KivoBot's bots answer, measured with the reply quality test in
[T47-T52-ui-round-3-packets.md](T47-T52-ui-round-3-packets.md) (T52). Each pass sends the same
12 tasks to a bot on Claude Code and a bot on Codex, then a bot on the other program scores
each answer against a fixed rubric. Speed is measured, not judged.

Run a pass with \`bun run scripts/reply-quality/run.ts --pass <name>\`. The answers, scorings,
and timings are saved in \`.artifacts/t52/reply-quality/<pass>/\`.

## Honest limits

- KivoBot runs on the owner's Mac with the owner's programs, so bots work only while the Mac
  is awake.
- Answer quality depends on the model picked.
- Public share links wait for an ADR.
- The scores come from one model judging another, not from people.
`;

function markers(pass: string): { start: string; end: string } {
  return {
    start: `<!-- reply-quality:${pass}:start -->`,
    end: `<!-- reply-quality:${pass}:end -->`,
  };
}

/** Puts a pass's generated section into the report text, keeping everything else. */
export function mergeSection(doc: string, pass: string, section: string): string {
  const { start, end } = markers(pass);
  const block = `${start}\n${section}\n${end}`;
  const at = doc.indexOf(start);
  const until = doc.indexOf(end);
  if (at !== -1 && until > at) return `${doc.slice(0, at)}${block}${doc.slice(until + end.length)}`;
  const heading = `## Pass \`${pass}\`\n\n${block}\n\n`;
  const limits = doc.indexOf("## Honest limits");
  return limits === -1
    ? `${doc.trimEnd()}\n\n${heading}`
    : `${doc.slice(0, limits)}${heading}${doc.slice(limits)}`;
}

/** Writes the pass's section. The last usage summary is kept next to the pass's records. */
export function writeReport(root: string, pass: string, summary: UsageSummary | null): string {
  const saved = join(passDir(root, pass), "usage-summary.json");
  if (summary) writeFileSync(saved, `${JSON.stringify(summary, null, 2)}\n`);
  else if (existsSync(saved)) summary = JSON.parse(readFileSync(saved, "utf8")) as UsageSummary;
  const path = join(root, ...REPORT_PATH);
  const doc = existsSync(path) ? readFileSync(path, "utf8") : SKELETON;
  writeFileSync(path, mergeSection(doc, pass, passSection(root, pass, summary)));
  return path;
}

if (import.meta.main) {
  const at = process.argv.indexOf("--pass");
  const pass = at > -1 ? process.argv[at + 1] : undefined;
  if (!pass) {
    console.error("report: give --pass <name>.");
    process.exit(2);
  }
  const root = join(import.meta.dir, "..", "..");
  console.log(`report: wrote ${writeReport(root, pass, null)}`);
}

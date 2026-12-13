import type { BoardColumn, RunSummary } from "@kivobot/contracts";
import { type CoreStore, type RunRecord, toRun } from "../ports";
import { ACTIVE_STATUSES } from "./transitions";

// `runs.list` for the team board (master plan 4.16): each recent run with its bot, a title,
// and its column. It reads runs and cards only. It needs no storage of its own.

/** The calendar day of a time in a time zone, as YYYY-MM-DD. */
export function dayIn(ms: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" }).format(ms);
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

/** The first non-empty line of a request, cut to 120 characters. */
export function titleOf(record: RunRecord): string {
  if (record.helper) return record.helper.title;
  const line =
    record.request
      .split("\n")
      .find((l) => l.trim().length > 0)
      ?.trim() ?? "";
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
}

/**
 * The board column of a run, or null when it is not on the board: a run with a card that
 * waits for the user is under Needs you, an active run under Working, a queued run under
 * Waiting, and a run that ended today under Done.
 */
export function columnOf(
  record: RunRecord,
  waitsForUser: boolean,
  today: string,
  timeZone: string,
): BoardColumn | null {
  if (waitsForUser) return "needs_you";
  if (ACTIVE_STATUSES.includes(record.status)) return "working";
  if (record.status === "queued") return "waiting";
  if (record.endedAt === null) return null;
  return dayIn(Date.parse(record.endedAt), timeZone) === today ? "done" : null;
}

export function listBoard(
  store: CoreStore,
  query: { since?: string; limit: number; now: number; timeZone: string },
): RunSummary[] {
  const waiting = new Set<string>();
  for (const a of store.approvals.listByStatus(["pending"])) waiting.add(a.runId);
  for (const q of store.questions.listByStatus(["pending"])) waiting.add(q.runId);

  const runs = new Map<string, RunRecord>();
  const add = (record: RunRecord | null) => {
    if (record) runs.set(record.id, record);
  };
  for (const record of store.runs.listRecent({
    limit: query.limit,
    ...(query.since === undefined ? {} : { since: query.since }),
  })) {
    add(record);
  }
  // Active, queued, and waiting runs are on the board however old they are.
  for (const record of store.runs.listByStatus(["queued", ...ACTIVE_STATUSES])) add(record);
  for (const runId of waiting) add(store.runs.get(runId));

  const today = dayIn(query.now, query.timeZone);
  const out: RunSummary[] = [];
  for (const record of runs.values()) {
    const column = columnOf(record, waiting.has(record.id), today, query.timeZone);
    if (column === null) continue;
    out.push({ run: toRun(record), botId: record.botId, title: titleOf(record), column });
  }
  out.sort(
    (a, b) => b.run.queuedAt.localeCompare(a.run.queuedAt) || b.run.id.localeCompare(a.run.id),
  );
  return out.slice(0, query.limit);
}

import type {
  Approval,
  BoardColumn,
  Bot,
  Item,
  Question,
  Routine,
  Run,
  RunSummary,
} from "@kivobot/contracts";

// The team board's model (master plan 4.16). Pure: it turns the `runs.list` result and what
// the store already holds into four columns of cards. It keeps no state of its own.
//
// The column rules match `columnOf` in packages/core/src/runs/board.ts: a run with a card
// that waits for the user is under Needs you, an active run under Working, a queued run under
// Waiting, and a run that ended today under Done today.

export const COLUMNS: readonly BoardColumn[] = ["needs_you", "working", "waiting", "done"];

const ACTIVE: ReadonlySet<Run["status"]> = new Set([
  "starting",
  "running",
  "waiting_approval",
  "waiting_user",
]);

export function isActive(run: Run): boolean {
  return ACTIVE.has(run.status);
}

/** What started a run, as the card says it. A name is null when the page does not know it. */
export type RunSource =
  | { kind: "user" }
  | { kind: "routine"; name: string | null }
  | { kind: "peer"; name: string | null }
  | { kind: "reply" }
  | { kind: "handoff" }
  | { kind: "system" }
  | { kind: "helper"; parentName: string; model: string | null };

export interface BoardCard {
  run: Run;
  bot: Bot;
  /** The first line of the request. Empty when the page does not know it. */
  title: string;
  source: RunSource;
  column: BoardColumn;
  /** Open cards on this run that wait for the user, oldest first. */
  approvalIds: string[];
  questionIds: string[];
  /** A helper's question that its bot is answering first. */
  withBotQuestionId: string | null;
  /** Helper runs shown under this card. */
  helpers: BoardCard[];
}

export interface BoardModel {
  columns: Record<BoardColumn, BoardCard[]>;
  /** Cards shown in each column, helpers under a card included. */
  counts: Record<BoardColumn, number>;
  /** Runs that Stop all would stop: every active run, helpers included. */
  activeCount: number;
  /** Nothing in any column. */
  empty: boolean;
}

export interface BoardInput {
  /** The `runs.list` result, or null before it arrives. */
  summaries: RunSummary[] | null;
  /** The store's runs at the moment the list arrived. A run that changed since is newer. */
  baseline: Record<string, Run>;
  runs: Record<string, Run>;
  bots: Record<string, Bot>;
  approvals: Record<string, Approval>;
  questions: Record<string, Question>;
  items: Record<string, Item>;
  routines: Record<string, Routine>;
  now: number;
  timeZone: string;
}

/** The calendar day of a time in a time zone, as YYYY-MM-DD (the same rule as the daemon). */
export function dayIn(ms: number, timeZone: string): string {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" }).format(ms);
  } catch {
    return new Date(ms).toISOString().slice(0, 10);
  }
}

/** The first non-empty line of a text, cut to 120 characters. */
export function firstLine(text: string): string {
  const line =
    text
      .split("\n")
      .find((l) => l.trim().length > 0)
      ?.trim() ?? "";
  return line.length > 120 ? `${line.slice(0, 119)}…` : line;
}

/** The column of a run, or null when it is not on the board. */
export function columnFor(
  run: Run,
  waitsForUser: boolean,
  today: string,
  timeZone: string,
): BoardColumn | null {
  if (waitsForUser) return "needs_you";
  if (isActive(run)) return "working";
  if (run.status === "queued") return "waiting";
  if (run.endedAt === null) return null;
  return dayIn(Date.parse(run.endedAt), timeZone) === today ? "done" : null;
}

interface RunNotes {
  /** The note that says another bot asked: "{name} asked: {text}". */
  peer: string | null;
  routine: string | null;
}

/** One pass over the items: the notes that say who started each run. */
function notesByRun(items: Record<string, Item>, wanted: Set<string>): Map<string, RunNotes> {
  const out = new Map<string, RunNotes>();
  if (wanted.size === 0) return out;
  for (const item of Object.values(items)) {
    if (item.kind !== "note" || item.runId === null || !wanted.has(item.runId)) continue;
    const entry = out.get(item.runId) ?? { peer: null, routine: null };
    if (item.note === "peer_request_in") entry.peer = item.text;
    if (item.note === "routine_run") entry.routine = item.text;
    out.set(item.runId, entry);
  }
  return out;
}

/** "{name} asked: {text}" from the team bus, split into the asker and the text. */
export function splitPeerNote(text: string, bots: Bot[]): { name: string; text: string } | null {
  // The longest name first, so "Scout" does not match a note from "Scout Two".
  const byLength = [...bots].sort((a, b) => b.name.length - a.name.length);
  for (const bot of byLength) {
    const prefix = `${bot.name} asked: `;
    if (text.startsWith(prefix)) return { name: bot.name, text: text.slice(prefix.length) };
  }
  return null;
}

function sourceOf(
  run: Run,
  input: BoardInput,
  notes: RunNotes | undefined,
  botList: Bot[],
): RunSource {
  switch (run.trigger) {
    case "user":
      return { kind: "user" };
    case "routine": {
      const routine = run.triggerRef ? input.routines[run.triggerRef] : undefined;
      return { kind: "routine", name: routine?.name ?? null };
    }
    case "peer": {
      const split = notes?.peer ? splitPeerNote(notes.peer, botList) : null;
      return { kind: "peer", name: split?.name ?? null };
    }
    case "reply":
      return { kind: "reply" };
    case "handoff":
      return { kind: "handoff" };
    case "helper": {
      const parent = run.parentRunId ? runOf(run.parentRunId, input) : null;
      const parentBot = input.bots[parent?.botId ?? run.botId];
      return {
        kind: "helper",
        parentName: parentBot?.name ?? "",
        model: run.helper?.model ?? run.model,
      };
    }
    case "system":
      return { kind: "system" };
  }
}

function titleOf(
  run: Run,
  summaryTitle: string | undefined,
  input: BoardInput,
  notes: RunNotes | undefined,
  botList: Bot[],
): string {
  if (summaryTitle) return summaryTitle;
  if (run.helper) return firstLine(run.helper.title);
  if (run.triggerRef) {
    const item = input.items[run.triggerRef];
    if (item?.kind === "user_message") return firstLine(item.text);
  }
  if (notes?.peer) {
    const split = splitPeerNote(notes.peer, botList);
    if (split) return firstLine(split.text);
  }
  return "";
}

/** The newest copy of a run: the store's when it changed after the list arrived. */
function runOf(id: string, input: BoardInput, fromList?: Run): Run | null {
  const stored = input.runs[id];
  if (stored !== undefined && stored !== input.baseline[id]) return stored;
  return fromList ?? stored ?? null;
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

function sortColumn(column: BoardColumn, cards: BoardCard[]): BoardCard[] {
  const firstCard = (c: BoardCard) => [...c.approvalIds, ...c.questionIds].sort(byText)[0] ?? "";
  const tie = (a: BoardCard, b: BoardCard) => byText(a.run.id, b.run.id);
  switch (column) {
    case "needs_you":
      // The card that has waited longest first. Card ids are ULIDs, so they sort by time.
      return cards.sort((a, b) => byText(firstCard(a), firstCard(b)) || tie(a, b));
    case "working":
      return cards.sort(
        (a, b) =>
          byText(a.run.startedAt ?? a.run.queuedAt, b.run.startedAt ?? b.run.queuedAt) || tie(a, b),
      );
    case "waiting":
      return cards.sort((a, b) => byText(a.run.queuedAt, b.run.queuedAt) || tie(a, b));
    case "done":
      return cards.sort((a, b) => byText(b.run.endedAt ?? "", a.run.endedAt ?? "") || tie(b, a));
  }
}

/** Builds the four columns. */
export function buildBoard(input: BoardInput): BoardModel {
  const columns: Record<BoardColumn, BoardCard[]> = {
    needs_you: [],
    working: [],
    waiting: [],
    done: [],
  };
  const counts: Record<BoardColumn, number> = { needs_you: 0, working: 0, waiting: 0, done: 0 };
  if (input.summaries === null) return { columns, counts, activeCount: 0, empty: true };

  const waiting = new Map<string, { approvals: string[]; questions: string[] }>();
  const withBot = new Map<string, string>();
  for (const a of Object.values(input.approvals)) {
    if (a.status !== "pending") continue;
    const entry = waiting.get(a.runId) ?? { approvals: [], questions: [] };
    entry.approvals.push(a.id);
    waiting.set(a.runId, entry);
  }
  for (const q of Object.values(input.questions)) {
    if (q.status === "with_bot") withBot.set(q.runId, q.id);
    if (q.status !== "pending") continue;
    const entry = waiting.get(q.runId) ?? { approvals: [], questions: [] };
    entry.questions.push(q.id);
    waiting.set(q.runId, entry);
  }

  // Every run the list gave, then every run the store learned about since.
  const titles = new Map<string, string>();
  const runs = new Map<string, Run>();
  for (const s of input.summaries) {
    titles.set(s.run.id, s.title);
    const run = runOf(s.run.id, input, s.run);
    if (run) runs.set(run.id, run);
  }
  for (const run of Object.values(input.runs)) {
    if (!runs.has(run.id) && run !== input.baseline[run.id]) runs.set(run.id, run);
  }

  const botList = Object.values(input.bots);
  const unknown = new Set<string>();
  for (const run of runs.values()) {
    if (!titles.get(run.id) || run.trigger === "peer" || run.trigger === "routine")
      unknown.add(run.id);
  }
  const notes = notesByRun(input.items, unknown);

  const today = dayIn(input.now, input.timeZone);
  const cards = new Map<string, BoardCard>();
  let activeCount = 0;
  for (const run of runs.values()) {
    const bot = input.bots[run.botId];
    if (!bot) continue;
    const open = waiting.get(run.id);
    const column = columnFor(run, open !== undefined, today, input.timeZone);
    if (column === null) continue;
    if (isActive(run)) activeCount++;
    const runNotes = notes.get(run.id);
    cards.set(run.id, {
      run,
      bot,
      title: titleOf(run, titles.get(run.id), input, runNotes, botList),
      source: sourceOf(run, input, runNotes, botList),
      column,
      approvalIds: [...(open?.approvals ?? [])].sort(byText),
      questionIds: [...(open?.questions ?? [])].sort(byText),
      withBotQuestionId: withBot.get(run.id) ?? null,
      helpers: [],
    });
  }

  // A helper sits under its parent's card only while both are in the same column. In any
  // other case it is a card of its own in its own column, marked "Helper of {bot}", so it
  // is counted where it is and its Stop or its question shows there.
  for (const card of cards.values()) {
    const parentId = card.run.parentRunId;
    const parent = parentId ? cards.get(parentId) : undefined;
    if (parent && parent.column === card.column) {
      parent.helpers.push(card);
    } else {
      columns[card.column].push(card);
    }
  }
  for (const column of COLUMNS) {
    sortColumn(column, columns[column]);
    for (const card of columns[column]) {
      card.helpers.sort(
        (a, b) => byText(a.run.queuedAt, b.run.queuedAt) || byText(a.run.id, b.run.id),
      );
      counts[column] += 1 + card.helpers.length;
    }
  }
  const empty = COLUMNS.every((c) => counts[c] === 0);
  return { columns, counts, activeCount, empty };
}

/**
 * A column held still while the pointer or focus is on it (DESIGN.md: a list never moves an
 * item under the pointer or focus). The cards shown before keep their order, with their live
 * data; a card that left the column leaves. New cards wait, and show when the pointer and
 * focus leave. The column's count already includes them.
 */
export function holdColumn(shownIds: readonly string[], live: BoardCard[]): BoardCard[] {
  const byId = new Map(live.map((card) => [card.run.id, card]));
  return shownIds.flatMap((id) => {
    const card = byId.get(id);
    return card ? [card] : [];
  });
}

/** Every card in a column in reading order: each card, then its helpers. */
export function flatCards(cards: BoardCard[]): BoardCard[] {
  return cards.flatMap((c) => [c, ...c.helpers]);
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** The time in a ULID's first ten characters, or null when the id is not a ULID. */
export function ulidTime(id: string): number | null {
  if (id.length < 26) return null;
  let ms = 0;
  for (const ch of id.slice(0, 10).toUpperCase()) {
    const v = CROCKFORD.indexOf(ch);
    if (v < 0) return null;
    ms = ms * 32 + v;
  }
  return ms;
}

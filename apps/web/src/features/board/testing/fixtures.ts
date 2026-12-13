// Fixtures for the board's tests and its screenshots: three bots, runs in every column, an
// approval, a question, a helper under its parent, a failed run, and 200 finished runs.

import type {
  Approval,
  Bot,
  Item,
  Question,
  Routine,
  Run,
  RunSummary,
  Settings,
} from "@kivobot/contracts";
import { defaultSettings } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { useAppStore } from "../../../hooks";
import type { AppState } from "../../../state/types";
import type { BoardInput } from "../model";

/** 2026-11-23 15:00 UTC. */
export const NOW = Date.parse("2026-11-23T15:00:00.000Z");
const at = (minutesAgo: number) => new Date(NOW - minutesAgo * 60_000).toISOString();

/** A ULID-shaped id: ten time characters, then a readable tail. */
const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
export function ulid(ms: number, tail: string): string {
  let time = "";
  let n = ms;
  for (let i = 0; i < 10; i++) {
    time = CROCKFORD[n % 32] + time;
    n = Math.floor(n / 32);
  }
  return `${time}${tail.toUpperCase().padStart(16, "0").slice(-16)}`;
}

export function makeBot(id: string, name: string, patch: Partial<Bot> = {}): Bot {
  return {
    ...examples.bot,
    id,
    name,
    slug: name.toLowerCase(),
    isPrimary: false,
    ...patch,
    status: { ...examples.bot.status, ...patch.status },
  };
}

export const kivo = makeBot("BOTKIVO", "Kivo", {
  isPrimary: true,
  avatar: { shape: "crane", color: "teal" },
  status: { ...examples.bot.status, state: "working", activity: "Running tests", needsYou: false },
});
export const scout = makeBot("BOTSCOUT", "Scout", {
  avatar: { shape: "fox", color: "ember" },
  status: { ...examples.bot.status, state: "waiting_approval", activity: null, needsYou: true },
});
export const writer = makeBot("BOTWRITER", "Writer", {
  avatar: { shape: "boat", color: "indigo" },
  status: { ...examples.bot.status, state: "thinking", activity: null, needsYou: false },
});
export const bots = { [kivo.id]: kivo, [scout.id]: scout, [writer.id]: writer };

export function makeRun(id: string, botId: string, patch: Partial<Run> = {}): Run {
  return {
    ...examples.run,
    id,
    botId,
    trigger: "user",
    triggerRef: null,
    status: "running",
    error: null,
    queuedAt: at(10),
    startedAt: at(9),
    endedAt: null,
    parentRunId: null,
    helper: null,
    ...patch,
  };
}

export const runs = {
  kivoWorking: makeRun("RUNKIVOWORK", kivo.id, { startedAt: at(3), queuedAt: at(3) }),
  scoutApproval: makeRun("RUNSCOUTAPPR", scout.id, { status: "waiting_approval" }),
  writerQuestion: makeRun("RUNWRITERQ", writer.id, { status: "waiting_user" }),
  kivoQueued: makeRun("RUNKIVOQUEUE", kivo.id, {
    status: "queued",
    startedAt: null,
    queuedAt: at(2),
  }),
  writerRoutine: makeRun("RUNWRITERRT", writer.id, {
    status: "queued",
    trigger: "routine",
    triggerRef: "ROUTINEDIGEST",
    startedAt: null,
    queuedAt: at(1),
  }),
  kivoHelper: makeRun("RUNKIVOHELP", kivo.id, {
    trigger: "helper",
    parentRunId: "RUNKIVOWORK",
    model: "gpt-6.2-sol",
    startedAt: at(1),
    helper: {
      connectionId: examples.connection.id,
      model: "gpt-6.2-sol",
      effort: "high",
      role: "review",
      title: "Check the parser",
      mayChangeFiles: false,
      delivered: false,
    },
  }),
  scoutDone: makeRun("RUNSCOUTDONE", scout.id, {
    status: "completed",
    trigger: "peer",
    startedAt: at(50),
    endedAt: at(40),
  }),
  writerFailed: makeRun("RUNWRITERFAIL", writer.id, {
    status: "failed",
    startedAt: at(30),
    endedAt: at(25),
    error: { code: "engine_exit", message: "The engine stopped with exit code 1.\nSee the log." },
  }),
  yesterday: makeRun("RUNOLD", scout.id, {
    status: "completed",
    startedAt: "2026-11-22T10:00:00.000Z",
    endedAt: "2026-11-22T10:05:00.000Z",
  }),
};

export const approval: Approval = {
  ...examples.approval,
  id: ulid(NOW - 4 * 60_000, "APPROVAL1"),
  botId: scout.id,
  runId: runs.scoutApproval.id,
  title: "Run a command",
  detail: "rm -rf build",
  warning: "This deletes the build folder in the workspace.",
  status: "pending",
  helperLabel: null,
};

export const question: Question = {
  ...examples.question,
  id: ulid(NOW - 6 * 60_000, "QUESTION1"),
  botId: writer.id,
  runId: runs.writerQuestion.id,
  questions: [
    { id: "q1", text: "Which tone should the post use?", options: ["Plain", "Warm"], multi: false },
  ],
  status: "pending",
  answers: null,
  helperLabel: null,
  answeredBy: null,
};

export const routine: Routine = {
  ...examples.routine,
  id: "ROUTINEDIGEST",
  botId: writer.id,
  name: "Morning digest",
};

/** The peer note the team bus writes in the asked bot's chat. */
export const peerNote: Item = {
  ...examples.items.note,
  id: "ITEMPEERNOTE",
  botId: scout.id,
  runId: runs.scoutDone.id,
  note: "peer_request_in",
  text: "Kivo asked: Find three recent papers on fold patterns",
};

const titles: Record<string, string> = {
  [runs.kivoWorking.id]: "Fix the failing parser tests",
  [runs.scoutApproval.id]: "Clean the build folder and rebuild",
  [runs.writerQuestion.id]: "Draft the launch post",
  [runs.kivoQueued.id]: "Then update the changelog",
  [runs.writerRoutine.id]: "Write the morning digest",
  [runs.kivoHelper.id]: "Check the parser",
  [runs.scoutDone.id]: "Find three recent papers on fold patterns",
  [runs.writerFailed.id]: "Summarise the meeting notes",
};

export function summary(run: Run, column: RunSummary["column"], title?: string): RunSummary {
  return { run, botId: run.botId, title: title ?? titles[run.id] ?? "", column };
}

/** The `runs.list` result for the full board. */
export const fullList: RunSummary[] = [
  summary(runs.kivoWorking, "working"),
  summary(runs.scoutApproval, "needs_you"),
  summary(runs.writerQuestion, "needs_you"),
  summary(runs.kivoQueued, "waiting"),
  summary(runs.writerRoutine, "waiting"),
  summary(runs.kivoHelper, "working"),
  summary(runs.scoutDone, "done"),
  summary(runs.writerFailed, "done"),
];

export const settings: Settings = {
  ...defaultSettings({ timeZone: "UTC", memoryGb: 16 }),
  onboardingDone: true,
  maxConcurrentRuns: 2,
  animateAvatars: false,
};

export function boardInput(patch: Partial<BoardInput> = {}): BoardInput {
  return {
    summaries: fullList,
    baseline: {},
    runs: {},
    bots,
    approvals: { [approval.id]: approval },
    questions: { [question.id]: question },
    items: { [peerNote.id]: peerNote },
    routines: { [routine.id]: routine },
    now: NOW,
    timeZone: "UTC",
    ...patch,
  };
}

/** 200 runs that finished today, for the scroll test and its screenshot. */
export function manyDone(count = 200): RunSummary[] {
  const botIds = [kivo.id, scout.id, writer.id];
  return Array.from({ length: count }, (_, i) => {
    const run = makeRun(`RUNDONE${String(i).padStart(4, "0")}`, botIds[i % 3] as string, {
      status: i % 17 === 0 ? "failed" : "completed",
      startedAt: at(600 - i * 2),
      endedAt: at(599 - i * 2),
      error: i % 17 === 0 ? { code: "engine_exit", message: "The engine stopped." } : null,
    });
    return summary(run, "done", `Finished task number ${i + 1}`);
  });
}

/** Puts the board's store state in place for a static render. */
export function seed(patch: Partial<AppState> = {}): void {
  const next: Partial<AppState> = {
    connection: "open",
    ready: true,
    settings,
    bots,
    approvals: { [approval.id]: approval },
    questions: { [question.id]: question },
    runs: {},
    items: { [peerNote.id]: peerNote },
    routines: { [routine.id]: routine },
    ...patch,
  };
  useAppStore.setState(next);
  Object.assign(useAppStore.getInitialState(), next);
}

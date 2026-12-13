import { describe, expect, test } from "bun:test";
import type { RunStatus } from "@kivobot/contracts";
import { type Harness, harness } from "./test-harness";
import {
  canTransition,
  DIAGRAM_TRANSITIONS,
  EXTRA_TRANSITIONS,
  type Transition,
} from "./transitions";

// Master plan 4.5: every arrow of the run state diagram, each driven through the
// orchestrator with the scripted engine and the fake clock. Every change any scenario makes
// must be an arrow of the table.

const seen: Array<[RunStatus, RunStatus]> = [];
const key = ([from, to]: Transition) => `${from} -> ${to}`;

async function approval(h: Harness, runId: string, requestId = "a1") {
  h.engine.last().emit({
    type: "approval_request",
    requestId,
    callId: null,
    toolKind: "shell",
    title: "Run a command",
    detail: "rm -rf build",
    canAlwaysAllow: true,
  });
  await h.until(() => h.status(runId) === "waiting_approval", "waiting_approval");
}

async function question(h: Harness, runId: string, requestId = "q1") {
  h.engine.last().emit({
    type: "question_request",
    requestId,
    questions: [{ id: "color", text: "Which colour?", options: ["Teal", "Rose"], multi: false }],
  });
  await h.until(() => h.status(runId) === "waiting_user", "waiting_user");
}

async function running(h: Harness, runId: string) {
  await h.until(() => h.status(runId) === "running", "running");
}

function pendingApproval(h: Harness) {
  const card = h.store.approvals.listByStatus(["pending"])[0];
  if (!card) throw new Error("no pending approval");
  return card;
}

function pendingQuestion(h: Harness) {
  const card = h.store.questions.listByStatus(["pending"])[0];
  if (!card) throw new Error("no pending question");
  return card;
}

type Scenario = { transitions: Transition[]; name: string; run(h: Harness): Promise<Harness> };

const scenarios: Scenario[] = [
  {
    name: "a reply that completes",
    transitions: [
      ["queued", "starting"],
      ["starting", "running"],
      ["running", "completed"],
    ],
    async run(h) {
      const { run } = h.send("hi");
      await running(h, run.id);
      h.engine.last().end();
      await h.runtime.orchestrator.whenEnded(run.id);
      return h;
    },
  },
  {
    name: "a provider that cannot start",
    transitions: [["starting", "failed"]],
    async run(h) {
      h.store.bots.update({ ...h.bot, connectionId: "mock-c" });
      const { run } = h.send("hi");
      await h.runtime.orchestrator.whenEnded(run.id);
      expect(h.run(run.id).error?.code).toBe("engine_unavailable");
      return h;
    },
  },
  {
    name: "an approval that is allowed",
    transitions: [
      ["running", "waiting_approval"],
      ["waiting_approval", "running"],
    ],
    async run(h) {
      const { run } = h.send("hi");
      await running(h, run.id);
      await approval(h, run.id);
      await h.runtime.orchestrator.respondApproval(pendingApproval(h).id, "allow_once");
      expect(h.status(run.id)).toBe("running");
      expect(h.engine.last().approvals).toEqual([{ requestId: "a1", decision: "allow" }]);
      h.engine.last().end();
      await h.runtime.orchestrator.whenEnded(run.id);
      return h;
    },
  },
  {
    name: "a question that is answered",
    transitions: [
      ["running", "waiting_user"],
      ["waiting_user", "running"],
    ],
    async run(h) {
      const { run } = h.send("hi");
      await running(h, run.id);
      await question(h, run.id);
      await h.runtime.orchestrator.answerQuestion(pendingQuestion(h).id, { color: ["Teal"] });
      expect(h.status(run.id)).toBe("running");
      h.engine.last().end();
      await h.runtime.orchestrator.whenEnded(run.id);
      return h;
    },
  },
  {
    name: "a turn that fails",
    transitions: [["running", "failed"]],
    async run(h) {
      const { run } = h.send("hi");
      await running(h, run.id);
      h.engine.last().end("failed", "boom");
      await h.runtime.orchestrator.whenEnded(run.id);
      expect(h.run(run.id).error?.code).toBe("boom");
      return h;
    },
  },
  {
    name: "a queued run that is stopped",
    transitions: [["queued", "cancelled"]],
    async run(h) {
      h.settings({ paused: true });
      const { run } = h.send("hi");
      expect(h.runtime.orchestrator.stopRun(run.id)).toBe(true);
      return h;
    },
  },
  {
    name: "a running run that is stopped",
    transitions: [["running", "cancelled"]],
    async run(h) {
      const { run } = h.send("hi");
      await running(h, run.id);
      h.runtime.orchestrator.stopRun(run.id);
      await h.runtime.orchestrator.whenEnded(run.id);
      expect(h.engine.last().interrupts).toBe(1);
      return h;
    },
  },
  {
    name: "a run waiting on an approval that is stopped",
    transitions: [["waiting_approval", "cancelled"]],
    async run(h) {
      const { run } = h.send("hi");
      await running(h, run.id);
      await approval(h, run.id);
      h.runtime.orchestrator.stopRun(run.id);
      await h.runtime.orchestrator.whenEnded(run.id);
      return h;
    },
  },
  {
    name: "a run waiting on an approval when a new message comes",
    transitions: [["waiting_approval", "cancelled"]],
    async run(h) {
      const { run } = h.send("hi");
      await running(h, run.id);
      await approval(h, run.id);
      const next = h.send("never mind, do this instead");
      await h.runtime.orchestrator.whenEnded(run.id);
      expect(h.store.approvals.listForRun(run.id)[0]?.status).toBe("cancelled");
      await running(h, next.run.id);
      h.engine.last().end();
      await h.runtime.orchestrator.whenEnded(next.run.id);
      return h;
    },
  },
  {
    name: "a run waiting on a question when a new message comes",
    transitions: [["waiting_user", "cancelled"]],
    async run(h) {
      const { run } = h.send("hi");
      await running(h, run.id);
      await question(h, run.id);
      h.send("actually, something else");
      await h.runtime.orchestrator.whenEnded(run.id);
      expect(h.store.questions.listForRun(run.id)[0]?.status).toBe("cancelled");
      return h;
    },
  },
  {
    name: "a routine's approval that times out",
    transitions: [["waiting_approval", "expired"]],
    async run(h) {
      const run = h.runtime.orchestrator.startRun({
        botId: h.bot.id,
        trigger: "routine",
        request: "Tidy the build folder",
      });
      await running(h, run.id);
      await approval(h, run.id);
      h.clock.advance(30 * 60_000);
      await h.runtime.orchestrator.whenEnded(run.id);
      return h;
    },
  },
  {
    name: "a running run when the daemon restarts",
    transitions: [["running", "interrupted"]],
    async run(h) {
      const { run } = h.send("hi");
      await running(h, run.id);
      const after = await h.restart();
      expect(after.status(run.id)).toBe("interrupted");
      return after;
    },
  },
  // ---- arrows the diagram leaves out ----
  {
    name: "a run stopped while its engine starts",
    transitions: [["starting", "cancelled"]],
    async run(h) {
      const release = h.engine.holdOpen();
      const { run } = h.send("hi");
      await h.flush();
      expect(h.status(run.id)).toBe("starting");
      h.runtime.orchestrator.stopRun(run.id);
      release();
      await h.runtime.orchestrator.whenEnded(run.id);
      return h;
    },
  },
  {
    name: "a restart while the engine starts",
    transitions: [["starting", "interrupted"]],
    async run(h) {
      h.engine.holdOpen();
      const { run } = h.send("hi");
      await h.flush();
      return h.restart().then((after) => {
        expect(after.status(run.id)).toBe("interrupted");
        return after;
      });
    },
  },
  {
    name: "a restart while cards are open",
    transitions: [
      ["waiting_approval", "interrupted"],
      ["waiting_user", "interrupted"],
    ],
    async run(h) {
      const first = h.send("hi");
      await running(h, first.run.id);
      await approval(h, first.run.id);
      const other = h.newBot("Scout", "mock-b");
      const second = h.send("hello", { botId: other.id });
      await h.until(() => h.status(second.run.id) === "running");
      h.engineB.last().emit({
        type: "question_request",
        requestId: "q9",
        questions: [{ id: "x", text: "Which?", options: [], multi: false }],
      });
      await h.until(() => h.status(second.run.id) === "waiting_user");
      return h.restart();
    },
  },
  {
    name: "a peer's question that times out",
    transitions: [["waiting_user", "expired"]],
    async run(h) {
      const run = h.runtime.orchestrator.startRun({
        botId: h.bot.id,
        trigger: "peer",
        request: "What colour?",
      });
      await running(h, run.id);
      await question(h, run.id);
      h.clock.advance(30 * 60_000);
      await h.runtime.orchestrator.whenEnded(run.id);
      return h;
    },
  },
  {
    name: "an engine that dies while a card is open, after a command started",
    transitions: [
      ["waiting_approval", "failed"],
      ["waiting_user", "failed"],
    ],
    async run(h) {
      for (const kind of ["approval", "question"] as const) {
        const { run } = h.send("hi");
        await running(h, run.id);
        h.engine.last().emit({
          type: "tool_start",
          callId: "t1",
          toolKind: "shell",
          title: "Run make",
          input: {},
        });
        if (kind === "approval") await approval(h, run.id);
        else await question(h, run.id);
        h.engine.last().crash();
        await h.runtime.orchestrator.whenEnded(run.id);
        expect(h.run(run.id).error?.code).toBe("engine_exited");
      }
      return h;
    },
  },
  {
    name: "two cards of one run at once",
    transitions: [
      ["waiting_user", "waiting_approval"],
      ["waiting_approval", "waiting_user"],
    ],
    async run(h) {
      const { run } = h.send("hi");
      await running(h, run.id);
      await question(h, run.id);
      h.engine.last().emit({
        type: "approval_request",
        requestId: "a2",
        callId: null,
        toolKind: "shell",
        title: "Run",
        detail: "make",
        canAlwaysAllow: false,
      });
      await h.until(() => h.status(run.id) === "waiting_approval");
      await h.runtime.orchestrator.respondApproval(pendingApproval(h).id, "deny");
      expect(h.status(run.id)).toBe("waiting_user");
      await h.runtime.orchestrator.answerQuestion(pendingQuestion(h).id, { color: ["Rose"] });
      expect(h.status(run.id)).toBe("running");
      h.engine.last().end();
      await h.runtime.orchestrator.whenEnded(run.id);
      return h;
    },
  },
];

describe("the run state machine (master plan 4.5)", () => {
  for (const scenario of scenarios) {
    test(`${scenario.transitions.map(key).join(", ")}: ${scenario.name}`, async () => {
      const h = harness();
      const after = await scenario.run(h);
      for (const transition of scenario.transitions) {
        expect(h.transitions.map(key)).toContain(key(transition));
      }
      seen.push(...h.transitions);
      await after.runtime.stop();
    });
  }

  test("every change the scenarios made is an arrow of the table", () => {
    expect(seen.length).toBeGreaterThan(40);
    expect(seen.filter(([from, to]) => !canTransition(from, to)).map(key)).toEqual([]);
  });

  test("every arrow of the diagram and every extra arrow has a scenario", () => {
    const covered = new Set(scenarios.flatMap((s) => s.transitions.map(key)));
    for (const transition of DIAGRAM_TRANSITIONS) expect(covered).toContain(key(transition));
    for (const { transition } of EXTRA_TRANSITIONS) expect(covered).toContain(key(transition));
  });

  test("arrows outside the table are refused", () => {
    expect(canTransition("completed", "running")).toBe(false);
    expect(canTransition("interrupted", "starting")).toBe(false);
    expect(canTransition("queued", "running")).toBe(false);
    expect(canTransition("expired", "queued")).toBe(false);
  });
});

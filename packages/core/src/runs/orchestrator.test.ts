import { describe, expect, test } from "bun:test";
import type { AppEvent, Item, LiveEvent } from "@kivobot/contracts";
import type { EngineAdapter, EngineEvent, EngineSession } from "@kivobot/engine-kit";
import { createMockAdapter, longText, MOCK_A } from "@kivobot/engine-kit/mock";
import { FakeClock } from "../clock";
import { createMemoryStore, testRuntime } from "../testing";

const avatar = { shape: "crane", color: "teal" } as const;

function setup(options: Parameters<typeof testRuntime>[0] = {}) {
  const t = testRuntime(options);
  const events: Array<{ seq: number; event: AppEvent }> = [];
  const live: LiveEvent[] = [];
  t.runtime.hub.subscribe({
    event: (seq, event) => events.push({ seq, event }),
    live: (event) => live.push(event),
  });
  t.runtime.start();
  const bot = t.runtime.bots.create({ name: "Kivo", avatar, connectionId: "mock-a" });
  let n = 0;
  const send = (text: string, extra: { sendNow?: boolean; botId?: string } = {}) =>
    t.runtime.orchestrator.send({
      botId: extra.botId ?? bot.id,
      text,
      clientId: `c${++n}`,
      ...(extra.sendNow ? { sendNow: true } : {}),
    });
  const items = (botId = bot.id) =>
    t.store.items.history(botId, { limit: 200, mainChatOnly: true }).items;
  return { ...t, bot, events, live, send, items };
}

async function until(check: () => boolean, ms = 3_000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error("timed out");
    await Bun.sleep(5);
  }
}

describe("a turn from chat.send to the stored items", () => {
  test("stores the message and the run first, streams the reply, and ends completed", async () => {
    const t = setup();
    const { item, run } = t.send("/mock hello");
    expect(item).toMatchObject({ kind: "user_message", text: "/mock hello", queued: false });
    await t.runtime.orchestrator.whenEnded(run.id);

    const stored = t.items();
    expect(stored.map((i) => i.kind)).toEqual(["user_message", "bot_message"]);
    const reply = stored[1] as Extract<Item, { kind: "bot_message" }>;
    expect(reply.streaming).toBe(false);
    expect(reply.text).toContain("This is Mock A, the mock engine");

    const deltas = t.live
      .filter((e) => e.type === "item.delta" && e.itemId === reply.id)
      .map((e) => (e as { append: string }).append)
      .join("");
    expect(deltas).toBe(reply.text);

    const finalRun = t.store.runs.get(run.id);
    expect(finalRun).toMatchObject({ status: "completed", connectionId: "mock-a" });
    expect(finalRun?.usage).toEqual({ inputTokens: 120, outputTokens: 40 });
    expect(finalRun?.sessionId).not.toBeNull();
    expect(t.store.sessions.get(finalRun?.sessionId ?? "")?.engineSessionId).toMatch(
      /^mock-session-/,
    );

    const bot = t.store.bots.get(t.bot.id);
    expect(bot?.status).toMatchObject({ state: "done", unread: 1, needsYou: false });
    expect(bot?.status.preview).toStartWith("Hello. This is Mock A");
  });

  test("events arrive in seq order and the run moves queued, starting, running, completed", async () => {
    const t = setup();
    const { run } = t.send("/mock hello");
    await t.runtime.orchestrator.whenEnded(run.id);
    const seqs = t.events.map((e) => e.seq);
    expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
    const statuses = t.events
      .filter((e) => e.event.type === "run.updated" && e.event.run.id === run.id)
      .map((e) => (e.event as Extract<AppEvent, { type: "run.updated" }>).run.status);
    expect(statuses).toEqual(["queued", "starting", "running", "completed"]);
    const kinds = t.events.map((e) => e.event.type);
    expect(kinds.indexOf("item.added")).toBeLessThan(kinds.indexOf("run.updated"));
  });

  test("a resend with the same client id makes no second message", async () => {
    const t = setup();
    const first = t.runtime.orchestrator.send({ botId: t.bot.id, text: "hi", clientId: "same" });
    const again = t.runtime.orchestrator.send({ botId: t.bot.id, text: "hi", clientId: "same" });
    expect(again.item.id).toBe(first.item.id);
    expect(again.run.id).toBe(first.run.id);
    await t.runtime.orchestrator.whenEnded(first.run.id);
    expect(t.items().filter((i) => i.kind === "user_message")).toHaveLength(1);
  });

  test("the second turn reuses the session", async () => {
    const t = setup();
    const a = t.send("one");
    await t.runtime.orchestrator.whenEnded(a.run.id);
    const b = t.send("two");
    await t.runtime.orchestrator.whenEnded(b.run.id);
    expect(t.store.runs.get(a.run.id)?.sessionId).toBe(
      t.store.runs.get(b.run.id)?.sessionId ?? "x",
    );
  });
});

describe("the queue", () => {
  test("one run per bot: a message sent during a run waits, then moves after the reply", async () => {
    const t = setup({ delayScale: 0.02 });
    const first = t.send("/mock long");
    await until(() => t.live.some((e) => e.type === "item.delta"));
    const second = t.send("/mock hello");
    expect(second.item).toMatchObject({ queued: true });
    expect(t.store.runs.get(second.run.id)?.status).toBe("queued");
    await t.runtime.orchestrator.whenEnded(first.run.id);
    await t.runtime.orchestrator.whenEnded(second.run.id);

    const kinds = t.items().map((i) => `${i.kind}${i.kind === "user_message" ? `:${i.text}` : ""}`);
    expect(kinds).toEqual([
      "user_message:/mock long",
      "reasoning",
      "bot_message",
      "user_message:/mock hello",
      "bot_message",
    ]);
    expect(t.store.items.get(second.item.id)).toMatchObject({ queued: false });
  });

  test("the global cap holds the third bot until a slot frees", async () => {
    const t = setup({ delayScale: 0.02 });
    t.runtime.setSettings({ maxConcurrentRuns: 2 });
    const b2 = t.runtime.bots.create({ name: "Researcher", avatar, connectionId: "mock-a" });
    const b3 = t.runtime.bots.create({ name: "Scout", avatar, connectionId: "mock-b" });
    const r1 = t.send("/mock long");
    const r2 = t.send("/mock long", { botId: b2.id });
    const r3 = t.send("/mock hello", { botId: b3.id });
    expect(r3.item).toMatchObject({ queued: true });
    expect(t.store.runs.get(r3.run.id)?.status).toBe("queued");
    t.runtime.orchestrator.stopRun(r1.run.id);
    await t.runtime.orchestrator.whenEnded(r1.run.id);
    await until(() => t.store.runs.get(r3.run.id)?.status !== "queued");
    await t.runtime.orchestrator.whenEnded(r3.run.id);
    expect(t.store.runs.get(r3.run.id)?.status).toBe("completed");
    t.runtime.orchestrator.stopRun(r2.run.id);
    await t.runtime.orchestrator.whenEnded(r2.run.id);
  });

  test("a run waiting on a card does not hold a slot", async () => {
    const t = setup();
    t.runtime.setSettings({ maxConcurrentRuns: 1 });
    const other = t.runtime.bots.create({ name: "Scout", avatar, connectionId: "mock-b" });
    const asking = t.send("/mock approval");
    await until(() => t.store.approvals.listByStatus(["pending"]).length === 1);
    const second = t.send("/mock hello", { botId: other.id });
    await t.runtime.orchestrator.whenEnded(second.run.id);
    expect(t.store.runs.get(second.run.id)?.status).toBe("completed");
    t.runtime.orchestrator.stopRun(asking.run.id);
    await t.runtime.orchestrator.whenEnded(asking.run.id);
  });

  test("with Pause all on, a queued run waits until it is turned off", async () => {
    const t = setup();
    t.runtime.setSettings({ paused: true });
    const { run, item } = t.send("/mock hello");
    expect(item).toMatchObject({ queued: true });
    expect(t.store.runs.get(run.id)?.status).toBe("queued");
    t.runtime.setSettings({ paused: false });
    await t.runtime.orchestrator.whenEnded(run.id);
    expect(t.store.runs.get(run.id)?.status).toBe("completed");
  });

  test("a queued run can be cancelled before it starts", async () => {
    const t = setup();
    t.runtime.setSettings({ paused: true });
    const { run, item } = t.send("/mock hello");
    expect(t.runtime.orchestrator.stopRun(run.id)).toBe(true);
    expect(t.store.runs.get(run.id)?.status).toBe("cancelled");
    expect(t.store.items.get(item.id)).toMatchObject({ queued: false });
  });
});

describe("tools, plans, and cards", () => {
  test("tools become tool_call items with their status, output, and diff", async () => {
    const t = setup();
    const { run } = t.send("/mock tools");
    await t.runtime.orchestrator.whenEnded(run.id);
    const tools = t.items().filter((i) => i.kind === "tool_call") as Array<
      Extract<Item, { kind: "tool_call" }>
    >;
    expect(tools.map((i) => [i.toolKind, i.status])).toEqual([
      ["file_read", "completed"],
      ["search", "completed"],
      ["shell", "failed"],
      ["file_edit", "completed"],
      ["shell", "completed"],
    ]);
    expect(tools[2]?.output).toBe("0 pass\n1 fail\n");
    expect(tools[3]?.diff).toContain("+++ b/src/app.ts");
    expect(t.live.some((e) => e.type === "tool.output")).toBe(true);
    expect(
      t.live.some(
        (e) => e.type === "bot.activity" && e.state === "working" && e.activity === "Run bun test",
      ),
    ).toBe(true);
    expect(t.items().filter((i) => i.kind === "bot_message")).toHaveLength(2);
  });

  test("a plan is one item that updates", async () => {
    const t = setup();
    const { run } = t.send("/mock plan");
    await t.runtime.orchestrator.whenEnded(run.id);
    const plans = t.items().filter((i) => i.kind === "plan");
    expect(plans).toHaveLength(1);
    expect(plans[0]).toMatchObject({
      steps: [{ status: "done" }, { status: "done" }, { status: "done" }],
    });
  });

  for (const decision of ["allow_once", "deny"] as const) {
    test(`an approval card waits, puts the bot under Needs you, and ${decision} continues the run`, async () => {
      const t = setup();
      const { run } = t.send("/mock approval");
      await until(() => t.store.approvals.listByStatus(["pending"]).length === 1);
      const pending = t.store.approvals.listByStatus(["pending"])[0];
      expect(pending).toMatchObject({
        detail: "rm -rf build",
        toolKind: "shell",
        canAlwaysAllow: true,
      });
      expect(t.store.runs.get(run.id)?.status).toBe("waiting_approval");
      expect(t.store.bots.get(t.bot.id)?.status).toMatchObject({
        state: "waiting_approval",
        needsYou: true,
      });
      expect(t.runtime.snapshot().approvals).toHaveLength(1);

      const answered = await t.runtime.orchestrator.respondApproval(pending?.id ?? "", decision);
      expect(answered.status).toBe(decision === "deny" ? "denied" : "allowed");
      await t.runtime.orchestrator.whenEnded(run.id);
      expect(t.store.runs.get(run.id)?.status).toBe("completed");
      const tool = t.items().find((i) => i.kind === "tool_call");
      expect(tool).toMatchObject({ status: decision === "deny" ? "denied" : "completed" });
      expect(t.items().some((i) => i.kind === "approval")).toBe(true);
      expect(t.store.bots.get(t.bot.id)?.status.needsYou).toBe(false);
      expect(t.runtime.snapshot().approvals).toHaveLength(0);
      expect(t.store.auditLog.list(5)[0]).toMatchObject({ action: "approval.decided" });
      expect(t.runtime.orchestrator.respondApproval(pending?.id ?? "", "deny")).rejects.toThrow(
        "already answered",
      );
    });
  }

  test("a question card waits for the answers", async () => {
    const t = setup();
    const { run } = t.send("/mock question");
    await until(() => t.store.questions.listByStatus(["pending"]).length === 1);
    const question = t.store.questions.listByStatus(["pending"])[0];
    expect(t.store.runs.get(run.id)?.status).toBe("waiting_user");
    expect(
      t.runtime.orchestrator.answerQuestion(question?.id ?? "", { nope: ["x"] }),
    ).rejects.toThrow('There is no question "nope"');
    const answered = await t.runtime.orchestrator.answerQuestion(question?.id ?? "", {
      color: ["Amber"],
      sizes: ["Medium"],
    });
    expect(answered).toMatchObject({ status: "answered", answeredBy: "user" });
    await t.runtime.orchestrator.whenEnded(run.id);
    const last = t.items().at(-1) as { text: string };
    expect(last.text).toBe("Got it: a amber button in medium.");
  });
});

describe("stop, failure, and limits", () => {
  test("stop ends a streaming reply as cancelled with a note and keeps the session", async () => {
    const t = setup({ delayScale: 0.02 });
    const { run } = t.send("/mock long");
    await until(() => t.live.filter((e) => e.type === "item.delta").length > 5);
    expect(t.runtime.orchestrator.stopBot(t.bot.id)).toBe(true);
    await t.runtime.orchestrator.whenEnded(run.id);
    const final = t.store.runs.get(run.id);
    expect(final?.status).toBe("cancelled");
    expect(t.items().at(-1)).toMatchObject({ kind: "note", note: "run_stopped" });
    const reply = t.items().find((i) => i.kind === "bot_message") as {
      text: string;
      streaming: boolean;
    };
    expect(reply.streaming).toBe(false);
    expect(reply.text.length).toBeGreaterThan(0);
    expect(reply.text.length).toBeLessThan(longText().length);
    expect(t.store.sessions.get(final?.sessionId ?? "")?.endedAt).toBeNull();
  });

  test("a turn that ignores the stop is cut off after the grace period", async () => {
    const clock = new FakeClock();
    let disposed = false;
    const stubborn: EngineAdapter = {
      kind: "mock",
      probe: async () => {
        throw new Error("unused");
      },
      listModels: async () => [],
      signInCommand: () => null,
      openSession: async (): Promise<EngineSession> => ({
        engineSessionId: () => "stubborn",
        runTurn: () => ({
          [Symbol.asyncIterator]: () => ({
            next: () => new Promise<IteratorResult<EngineEvent>>(() => {}),
          }),
        }),
        respondApproval: async () => {},
        answerQuestion: async () => {},
        interrupt: async () => {},
        dispose: async () => {
          disposed = true;
        },
      }),
    };
    const t = setup({ clock, adapters: { "mock-a": stubborn } });
    const { run } = t.send("hi");
    await until(() => t.store.runs.get(run.id)?.status === "running");
    t.runtime.orchestrator.stopRun(run.id);
    clock.advance(4_999);
    expect(t.store.runs.get(run.id)?.status).toBe("running");
    clock.advance(1);
    await t.runtime.orchestrator.whenEnded(run.id);
    expect(t.store.runs.get(run.id)?.status).toBe("cancelled");
    expect(disposed).toBe(true);
  });

  test("an engine crash fails the run with the reason, and the next message works", async () => {
    const t = setup();
    const crashed = t.send("/mock crash");
    await t.runtime.orchestrator.whenEnded(crashed.run.id);
    expect(t.store.runs.get(crashed.run.id)).toMatchObject({
      status: "failed",
      error: { code: "engine_exited" },
    });
    const note = t.items().at(-1);
    expect(note).toMatchObject({ kind: "note", note: "run_failed", ref: "engine_exited" });
    expect(t.store.bots.get(t.bot.id)?.status.state).toBe("error");

    const next = t.send("/mock hello");
    await t.runtime.orchestrator.whenEnded(next.run.id);
    expect(t.store.runs.get(next.run.id)?.status).toBe("completed");
    expect(t.store.runs.get(next.run.id)?.sessionId).toBe(
      t.store.runs.get(crashed.run.id)?.sessionId ?? "x",
    );
  });

  test("a rate limit ends the run with one rate_limited note", async () => {
    const t = setup();
    const { run } = t.send("/mock rate_limit");
    await t.runtime.orchestrator.whenEnded(run.id);
    expect(t.store.runs.get(run.id)).toMatchObject({
      status: "failed",
      error: { code: "rate_limited" },
    });
    const notes = t.items().filter((i) => i.kind === "note");
    expect(notes.map((n) => (n as { note: string }).note)).toEqual(["rate_limited"]);
  });

  test("a provider that is not installed fails the run with a clear reason", async () => {
    const t = setup();
    t.store.bots.update({ ...t.bot, connectionId: "mock-c" });
    const { run } = t.send("hi");
    await t.runtime.orchestrator.whenEnded(run.id);
    expect(t.store.runs.get(run.id)).toMatchObject({
      status: "failed",
      error: { code: "engine_unavailable", message: "Mock C is not installed on this Mac." },
    });
  });

  test("stopAll stops every active run and returns the count", async () => {
    const t = setup({ delayScale: 0.02 });
    const other = t.runtime.bots.create({ name: "Scout", avatar, connectionId: "mock-b" });
    const a = t.send("/mock long");
    const b = t.send("/mock long", { botId: other.id });
    await until(() => t.store.runs.get(b.run.id)?.status === "running");
    expect(t.runtime.orchestrator.stopAll()).toBe(2);
    await t.runtime.orchestrator.whenEnded(a.run.id);
    await t.runtime.orchestrator.whenEnded(b.run.id);
    expect(t.store.runs.get(a.run.id)?.status).toBe("cancelled");
    expect(t.store.runs.get(b.run.id)?.status).toBe("cancelled");
  });
});

describe("streaming text is saved and can be caught up", () => {
  test("text is saved once a second without an event, and flushStreaming sends it", async () => {
    const clock = new FakeClock();
    const t = setup({ clock, delayScale: 0.02 });
    const { run } = t.send("/mock long");
    await until(() => t.live.filter((e) => e.type === "item.delta").length > 10);
    const reply = t.items().find((i) => i.kind === "bot_message") as { id: string; text: string };
    expect(t.store.items.get(reply.id)).toMatchObject({ text: "", streaming: true });

    const eventsBefore = t.events.length;
    clock.advance(1_000);
    const saved = t.store.items.get(reply.id) as { text: string };
    expect(saved.text.length).toBeGreaterThan(0);
    expect(t.events.length).toBe(eventsBefore);

    t.runtime.orchestrator.flushStreaming(t.bot.id);
    const flushed = t.events.at(-1)?.event as Extract<AppEvent, { type: "item.updated" }>;
    expect(flushed.type).toBe("item.updated");
    expect(flushed.item.id).toBe(reply.id);
    const sentSoFar = t.live
      .filter((e) => e.type === "item.delta" && e.itemId === reply.id)
      .map((e) => (e as { append: string }).append)
      .join("");
    expect((flushed.item as { text: string }).text).toBe(sentSoFar);

    t.runtime.orchestrator.stopRun(run.id);
    await t.runtime.orchestrator.whenEnded(run.id);
  });
});

describe("recovery after a restart", () => {
  test("active runs become interrupted with a note, cards are cancelled, and nothing runs again", async () => {
    const store = createMemoryStore();
    const first = setup({ store, delayScale: 0.02 });
    const longRun = first.send("/mock long");
    await until(() => first.live.filter((e) => e.type === "item.delta").length > 5);
    first.runtime.orchestrator.flushStreaming();
    const other = first.runtime.bots.create({ name: "Scout", avatar, connectionId: "mock-b" });
    const approvalRun = first.send("/mock approval", { botId: other.id });
    await until(() => store.approvals.listByStatus(["pending"]).length === 1);
    const queued = first.send("/mock hello");
    expect(store.runs.get(queued.run.id)?.status).toBe("queued");
    // A crash: the old runtime simply stops existing. Shutdown leaves run state alone.
    await first.runtime.stop();

    const second = testRuntime({ store, delayScale: 0 });
    const opened: string[] = [];
    second.runtime.hub.subscribe({
      event: (_seq, event) => {
        if (event.type === "run.updated" && event.run.status === "starting")
          opened.push(event.run.id);
      },
    });
    second.runtime.start();

    for (const id of [longRun.run.id, approvalRun.run.id]) {
      expect(store.runs.get(id)?.status).toBe("interrupted");
      const notes = store.items.listForRun(id).filter((i) => i.kind === "note");
      expect(notes).toMatchObject([{ note: "run_interrupted" }]);
    }
    expect(store.approvals.listByStatus(["pending"])).toHaveLength(0);
    expect(store.items.listStreaming()).toHaveLength(0);
    const partial = store.items
      .listForRun(longRun.run.id)
      .find((i) => i.kind === "bot_message") as {
      text: string;
    };
    expect(partial.text.length).toBeGreaterThan(0);
    expect(store.bots.get(other.id)?.status).toMatchObject({ state: "idle", needsYou: false });

    await second.runtime.orchestrator.whenEnded(queued.run.id);
    expect(store.runs.get(queued.run.id)?.status).toBe("completed");
    expect(opened).toEqual([queued.run.id]);
  });
});

describe("review round 1", () => {
  for (const scenario of ["approval", "question"] as const) {
    test(`a run that starts waiting on a ${scenario} card frees its slot for queued work`, async () => {
      const t = setup();
      t.runtime.setSettings({ maxConcurrentRuns: 1 });
      const other = t.runtime.bots.create({ name: "Scout", avatar, connectionId: "mock-b" });
      const asking = t.send(`/mock ${scenario}`);
      // Queued while the first run still holds the only slot.
      const queued = t.send("/mock hello", { botId: other.id });
      expect(t.store.runs.get(queued.run.id)?.status).toBe("queued");
      await until(
        () =>
          t.store.runs.get(asking.run.id)?.status ===
          (scenario === "approval" ? "waiting_approval" : "waiting_user"),
      );
      // Nothing else happens: the waiting transition alone must start the queued run.
      await t.runtime.orchestrator.whenEnded(queued.run.id);
      expect(t.store.runs.get(queued.run.id)?.status).toBe("completed");
      t.runtime.orchestrator.stopRun(asking.run.id);
      await t.runtime.orchestrator.whenEnded(asking.run.id);
    });
  }

  /** The mock engine, except that it refuses every answer. */
  function refusingAdapter(): EngineAdapter {
    const inner = createMockAdapter(MOCK_A, { delayScale: 0 });
    return {
      ...inner,
      async openSession(ctx) {
        const session = await inner.openSession(ctx);
        return {
          engineSessionId: () => session.engineSessionId(),
          runTurn: (input) => session.runTurn(input),
          respondApproval: async () => {
            throw new Error("the engine closed the request");
          },
          answerQuestion: async () => {
            throw new Error("the engine closed the request");
          },
          interrupt: () => session.interrupt(),
          dispose: () => session.dispose(),
        };
      },
    };
  }

  test("when the engine refuses an approval answer, the run fails with the reason and the call fails", async () => {
    const t = setup({ adapters: { "mock-a": refusingAdapter() } });
    const { run } = t.send("/mock approval");
    await until(() => t.store.approvals.listByStatus(["pending"]).length === 1);
    const card = t.store.approvals.listByStatus(["pending"])[0];
    expect(t.runtime.orchestrator.respondApproval(card?.id ?? "", "allow_once")).rejects.toThrow(
      "The engine did not take your answer, so the run stopped. the engine closed the request",
    );
    await t.runtime.orchestrator.whenEnded(run.id);
    expect(t.store.runs.get(run.id)).toMatchObject({
      status: "failed",
      error: {
        code: "engine_error",
        message: "The engine did not take your answer: the engine closed the request",
      },
    });
    expect(t.items().at(-1)).toMatchObject({ kind: "note", note: "run_failed" });
    expect(t.store.bots.get(t.bot.id)?.status).toMatchObject({ state: "error", needsYou: false });
    // The next message works on a fresh engine session.
    const next = t.send("/mock hello");
    await t.runtime.orchestrator.whenEnded(next.run.id);
    expect(t.store.runs.get(next.run.id)?.status).toBe("completed");
  });

  test("when the engine refuses a question's answers, the run fails with the reason and the call fails", async () => {
    const t = setup({ adapters: { "mock-a": refusingAdapter() } });
    const { run } = t.send("/mock question");
    await until(() => t.store.questions.listByStatus(["pending"]).length === 1);
    const card = t.store.questions.listByStatus(["pending"])[0];
    const error = await t.runtime.orchestrator
      .answerQuestion(card?.id ?? "", { color: ["Teal"], sizes: ["Small"] })
      .catch((e: { code: string }) => e);
    expect(error).toMatchObject({ code: "engine_unavailable" });
    await t.runtime.orchestrator.whenEnded(run.id);
    expect(t.store.runs.get(run.id)?.status).toBe("failed");
    expect(t.store.runs.get(run.id)?.error?.message).toContain("the engine closed the request");
  });
});

import { describe, expect, test } from "bun:test";
import { listBoard } from "./board";
import { type Harness, harness } from "./test-harness";

// Master plan 4.20 as the core runtime sees it: a helper's run is a child run with its own
// engine session. T25 builds the tools on top.

const helper = {
  connectionId: "mock-b",
  model: "mock-b-fast",
  effort: null,
  role: "do" as const,
  title: "Check the tests",
  mayChangeFiles: false,
};
const session = {
  connectionId: "mock-b",
  model: "mock-b-fast",
  effort: null,
  instructions: "You are a helper agent. Another agent gave you one task.",
};

async function parentAndChild(
  h: Harness,
  options: { trigger?: "user" | "routine"; model?: string | null } = {},
) {
  const model = options.model === undefined ? helper.model : options.model;
  const parent =
    options.trigger === "routine"
      ? h.runtime.orchestrator.startRun({ botId: h.bot.id, trigger: "routine", request: "Daily" })
      : h.send("use a helper").run;
  await h.until(() => h.status(parent.id) === "running", "parent running");
  // The bot waits for its helper, so it holds no slot (master plan 4.5).
  h.runtime.orchestrator.markWaiting(parent.id);
  const child = h.runtime.orchestrator.startRun({
    botId: h.bot.id,
    trigger: "helper",
    request: "Run the tests and report.",
    parentRunId: parent.id,
    helper: { ...helper, model },
    session: { ...session, model },
  });
  await h.until(() => h.status(child.id) === "running", "child running");
  return { parent, child, engine: h.engineB.last() };
}

describe("child runs", () => {
  test("with a cap of 1, a child run starts while its parent waits, on its own session", async () => {
    const h = harness({ settings: { maxConcurrentRuns: 1 } });
    const { parent, child, engine } = await parentAndChild(h);
    expect(h.run(child.id)).toMatchObject({
      trigger: "helper",
      parentRunId: parent.id,
      model: "mock-b-fast",
      permissionMode: "read_only",
      connectionId: "mock-b",
      helper: { title: "Check the tests", delivered: false },
    });
    expect(engine.ctx).toMatchObject({
      cwd: h.bot.workspacePath,
      model: "mock-b-fast",
      mode: "read_only",
      instructions: session.instructions,
      resumeId: null,
    });
    expect(h.support.tokens.get(engine.ctx.mcp.token)?.scope).toBe("helper");
    const record = h.store.sessions.get(h.run(child.id).sessionId ?? "");
    expect(record).toMatchObject({ scope: "helper", parentRunId: parent.id });
    expect(engine.turns[0]?.text).toBe("Run the tests and report.");
    expect(engine.turns[0]?.context).toContain("Trigger: helper.");
    await h.runtime.stop();
  });

  test("its items are absent from chat history and present in runs.get, and its messages set no preview", async () => {
    const h = harness();
    const { child, engine } = await parentAndChild(h);
    engine.emit({ type: "text_delta", text: "All 40 tests pass." });
    engine.emit({ type: "text_done", text: "All 40 tests pass." });
    await h.flush();
    const own = h.store.items.listForRun(child.id);
    expect(own.map((i) => i.kind)).toEqual(["bot_message"]);
    expect(own[0]?.fromHelper).toBe(true);
    expect(h.chat().some((i) => i.runId === child.id)).toBe(false);
    expect(h.store.bots.get(h.bot.id)?.status.preview).toBe("");
    engine.end();
    await h.runtime.orchestrator.whenEnded(child.id);
    expect(engine.disposed).toBe(true);
    expect(h.store.runs.listChildren(h.run(child.id).parentRunId ?? "")).toHaveLength(1);
    await h.runtime.stop();
  });

  test("stopping the parent ends the child as cancelled", async () => {
    const h = harness({ settings: { maxConcurrentRuns: 1 } });
    const { parent, child } = await parentAndChild(h);
    h.runtime.orchestrator.stopRun(parent.id);
    await h.runtime.orchestrator.whenEnded(child.id);
    await h.runtime.orchestrator.whenEnded(parent.id);
    expect(h.status(child.id)).toBe("cancelled");
    expect(h.status(parent.id)).toBe("cancelled");
    await h.runtime.stop();
  });

  test("a parent that fails takes its child along; one that completes leaves it working", async () => {
    const h = harness();
    const first = await parentAndChild(h);
    h.engine.last().end("failed", "boom");
    await h.runtime.orchestrator.whenEnded(first.child.id);
    expect(h.status(first.child.id)).toBe("cancelled");

    const second = await parentAndChild(h);
    h.engine.last().end();
    await h.runtime.orchestrator.whenEnded(second.parent.id);
    expect(h.status(second.child.id)).toBe("running");
    expect(h.store.bots.get(h.bot.id)?.status).toMatchObject({
      state: "working",
      activity: "Helper on mock-b-fast: Check the tests",
    });
    await h.runtime.stop();
  });

  test("a helper on the alias `default` names its provider until the engine names the model", async () => {
    const h = harness();
    const { child, engine } = await parentAndChild(h, { model: "default" });
    const connection = h.store.connections.get("mock-b");
    const provider = connection?.displayName ?? connection?.label;
    expect(h.store.bots.get(h.bot.id)?.status.activity).toBe(
      `Helper on ${provider}: Check the tests`,
    );
    engine.emit({ type: "session", engineSessionId: "s-real", model: "mock-b-real" });
    await h.flush();
    expect(h.run(child.id).helper?.model).toBe("mock-b-real");
    expect(h.store.bots.get(h.bot.id)?.status.activity).toBe(
      "Helper on mock-b-real: Check the tests",
    );
    await h.runtime.stop();
  });

  test("a working child shows the bot as Working with the helper's activity", async () => {
    const h = harness();
    const { engine } = await parentAndChild(h);
    engine.emit({
      type: "tool_start",
      callId: "t",
      toolKind: "shell",
      title: "Run bun test",
      input: {},
    });
    await h.flush();
    expect(h.store.bots.get(h.bot.id)?.status).toMatchObject({
      state: "working",
      activity: "Helper on mock-b-fast: Run bun test",
    });
    await h.runtime.stop();
  });

  test("a child's approval puts the bot under Needs you and is marked with the helper's model", async () => {
    const h = harness();
    const { child, engine } = await parentAndChild(h);
    engine.emit({
      type: "approval_request",
      requestId: "ha",
      callId: null,
      toolKind: "web_fetch",
      title: "Fetch a page",
      detail: "https://example.com",
      canAlwaysAllow: true,
    });
    await h.until(() => h.status(child.id) === "waiting_approval");
    const card = h.store.approvals.listForRun(child.id)[0];
    expect(card).toMatchObject({ status: "pending", helperLabel: "Mock B · mock-b-fast" });
    expect(h.store.bots.get(h.bot.id)?.status).toMatchObject({
      state: "waiting_approval",
      needsYou: true,
    });
    // The card is in the chat even though the helper's other items are not.
    expect(h.chat().some((i) => i.kind === "approval" && i.approvalId === card?.id)).toBe(true);
    // Always allow saves the rule for the bot.
    await h.runtime.orchestrator.respondApproval(card?.id ?? "", "allow_always");
    expect(h.runtime.orchestrator.listRules(h.bot.id)).toMatchObject([
      { toolKind: "web_fetch", prefix: "https://example.com" },
    ]);
    await h.runtime.stop();
  });

  test("a child of a routine whose card expires ends as expired with no card_expired note", async () => {
    const h = harness();
    const { child, engine } = await parentAndChild(h, { trigger: "routine" });
    engine.emit({
      type: "approval_request",
      requestId: "hx",
      callId: null,
      toolKind: "shell",
      title: "Run",
      detail: "make",
      canAlwaysAllow: false,
    });
    await h.until(() => h.status(child.id) === "waiting_approval");
    expect(h.store.approvals.listForRun(child.id)[0]?.expiresAt).not.toBeNull();
    h.clock.advance(30 * 60_000);
    await h.runtime.orchestrator.whenEnded(child.id);
    expect(h.status(child.id)).toBe("expired");
    const notes = h.store.items.listForRun(child.id).filter((i) => i.kind === "note");
    expect(notes.some((n) => n.kind === "note" && n.note === "card_expired")).toBe(false);
    await h.runtime.stop();
  });

  test("runs.runAgain refuses a helper's run", async () => {
    const h = harness();
    const { child, engine } = await parentAndChild(h);
    engine.end();
    await h.runtime.orchestrator.whenEnded(child.id);
    expect(() => h.runtime.orchestrator.runAgain(child.id)).toThrow("helper's run");
    await h.runtime.stop();
  });

  test("a child run skips its bot's queue", async () => {
    const h = harness();
    const parent = h.send("one").run;
    await h.until(() => h.status(parent.id) === "running");
    const queued = h.send("two");
    const child = h.runtime.orchestrator.startRun({
      botId: h.bot.id,
      trigger: "helper",
      request: "brief",
      parentRunId: parent.id,
      helper,
      session,
    });
    await h.until(() => h.status(child.id) === "running");
    expect(h.status(queued.run.id)).toBe("queued");
    await h.runtime.stop();
  });

  test("a child run needs its parent, its session settings, and its helper details", () => {
    const h = harness();
    expect(() =>
      h.runtime.orchestrator.startRun({ botId: h.bot.id, trigger: "helper", request: "x" }),
    ).toThrow("parent run");
    expect(() =>
      h.runtime.orchestrator.startRun({
        botId: h.bot.id,
        trigger: "helper",
        request: "x",
        parentRunId: "missing",
        helper,
        session,
      }),
    ).toThrow("not found");
  });
});

describe("a helper's question (master plan 4.20)", () => {
  async function ask(h: Harness, take: boolean) {
    const offered: string[] = [];
    h.runtime.orchestrator.setHelperQuestionHandler((question) => {
      offered.push(question.id);
      return take;
    });
    const { child, engine } = await parentAndChild(h);
    engine.emit({
      type: "question_request",
      requestId: "hq",
      questions: [
        { id: "lib", text: "Which test runner?", options: ["bun", "vitest"], multi: false },
      ],
    });
    await h.until(() => h.status(child.id) === "waiting_user");
    const question = h.store.questions.listForRun(child.id)[0];
    if (!question) throw new Error("no question");
    expect(offered).toEqual([question.id]);
    return { child, engine, question };
  }

  test("taken by the handler, it is with_bot: not pending, not under Needs you", async () => {
    const h = harness();
    const { child, question } = await ask(h, true);
    expect(question).toMatchObject({ status: "with_bot", helperLabel: "Mock B · mock-b-fast" });
    expect(h.runtime.snapshot().questions).toEqual([]);
    expect(h.store.bots.get(h.bot.id)?.status.needsYou).toBe(false);
    const board = listBoard(h.store, { limit: 50, now: h.clock.now(), timeZone: "UTC" });
    expect(board.find((s) => s.run.id === child.id)?.column).toBe("working");
    expect(h.chat().some((i) => i.kind === "question" && i.questionId === question.id)).toBe(true);
    await h.runtime.stop();
  });

  test("released, it becomes pending and puts the bot under Needs you", async () => {
    const h = harness();
    const { child, question } = await ask(h, true);
    h.runtime.orchestrator.releaseQuestion(question.id);
    expect(h.store.questions.get(question.id)?.status).toBe("pending");
    expect(h.runtime.snapshot().questions.map((q) => q.id)).toEqual([question.id]);
    expect(h.store.bots.get(h.bot.id)?.status.needsYou).toBe(true);
    const board = listBoard(h.store, { limit: 50, now: h.clock.now(), timeZone: "UTC" });
    expect(board.find((s) => s.run.id === child.id)?.column).toBe("needs_you");
    expect(() => h.runtime.orchestrator.releaseQuestion(question.id)).toThrow();
    await h.runtime.stop();
  });

  test("the first answer wins, and answeredBy says who answered", async () => {
    const h = harness();
    const { child, engine, question } = await ask(h, true);
    const answered = await h.runtime.orchestrator.answerQuestion(
      question.id,
      { lib: ["bun"] },
      "bot",
    );
    expect(answered).toMatchObject({ status: "answered", answeredBy: "bot" });
    expect(engine.answers).toEqual([{ requestId: "hq", answers: { lib: ["bun"] } }]);
    expect(h.status(child.id)).toBe("running");
    expect(
      h.runtime.orchestrator.answerQuestion(question.id, { lib: ["vitest"] }, "user"),
    ).rejects.toThrow("already answered");
    await h.runtime.stop();
  });

  test("not taken, it is pending for the user, who answers it", async () => {
    const h = harness();
    const { question } = await ask(h, false);
    expect(question.status).toBe("pending");
    expect(h.store.bots.get(h.bot.id)?.status.needsYou).toBe(true);
    const answered = await h.runtime.orchestrator.answerQuestion(question.id, { lib: ["vitest"] });
    expect(answered).toMatchObject({ status: "answered", answeredBy: "user" });
    await h.runtime.stop();
  });
});

describe("a helper's mode and context come from core (review round 1)", () => {
  function startChild(
    h: Harness,
    parentId: string,
    extra: { role?: "do" | "review" | "research"; mayChangeFiles?: boolean } = {},
  ) {
    return h.runtime.orchestrator.startRun({
      botId: h.bot.id,
      trigger: "helper",
      request: "brief",
      parentRunId: parentId,
      helper: {
        ...helper,
        role: extra.role ?? "do",
        mayChangeFiles: extra.mayChangeFiles ?? true,
      },
      // A caller that passes a mode is ignored: core derives it.
      session: { ...session, mode: "full_auto" } as typeof session,
    });
  }

  async function runningParent(h: Harness) {
    const parent = h.send("use a helper").run;
    await h.until(() => h.status(parent.id) === "running");
    return parent;
  }

  test("a Read only bot cannot start a Full auto helper: the passed mode is ignored", async () => {
    const h = harness();
    h.runtime.bots.update({ id: h.bot.id, permissionMode: "read_only" });
    const parent = await runningParent(h);
    const child = startChild(h, parent.id);
    await h.until(() => h.status(child.id) === "running");
    expect(h.run(child.id).permissionMode).toBe("read_only");
    expect(h.engineB.last().ctx.mode).toBe("read_only");
    await h.runtime.stop();
  });

  test("a helper that may change files gets its bot's mode; any other helper is Read only", async () => {
    const h = harness();
    h.runtime.bots.update({ id: h.bot.id, permissionMode: "auto_edit" });
    const parent = await runningParent(h);
    const doer = startChild(h, parent.id);
    const reviewer = startChild(h, parent.id, { role: "review" });
    const looker = startChild(h, parent.id, { mayChangeFiles: false });
    expect(h.run(doer.id).permissionMode).toBe("auto_edit");
    expect(h.run(reviewer.id).permissionMode).toBe("read_only");
    expect(h.run(looker.id).permissionMode).toBe("read_only");
    await h.runtime.stop();
  });

  test("Full auto for a helper needs a Full auto bot and the fullAutoAllowed setting", async () => {
    const h = harness({ settings: { fullAutoAllowed: true } });
    h.runtime.bots.update({ id: h.bot.id, permissionMode: "full_auto" });
    const parent = await runningParent(h);
    const child = startChild(h, parent.id);
    expect(h.run(child.id).permissionMode).toBe("full_auto");
    h.settings({ fullAutoAllowed: false });
    expect(() => startChild(h, parent.id)).toThrow("Full auto is switched off");
    await h.runtime.stop();
  });

  test("a helper queued before its bot was made stricter starts with the stricter mode", async () => {
    const h = harness({ settings: { maxConcurrentRuns: 1 } });
    h.runtime.bots.update({ id: h.bot.id, permissionMode: "auto_edit" });
    const parent = await runningParent(h);
    const child = startChild(h, parent.id);
    expect(h.status(child.id)).toBe("queued");
    h.runtime.bots.update({ id: h.bot.id, permissionMode: "read_only" });
    h.runtime.orchestrator.markWaiting(parent.id);
    await h.until(() => h.status(child.id) === "running");
    expect(h.run(child.id).permissionMode).toBe("read_only");
    expect(h.engineB.last().ctx.mode).toBe("read_only");
    await h.runtime.stop();
  });

  test("a helper's session never loads project instructions, even when its bot does", async () => {
    const h = harness();
    h.runtime.bots.update({ id: h.bot.id, loadProjectInstructions: true });
    const parent = await runningParent(h);
    expect(h.engine.last().ctx.loadProjectInstructions).toBe(true);
    const child = startChild(h, parent.id, { mayChangeFiles: false });
    await h.until(() => h.status(child.id) === "running");
    expect(h.engineB.last().ctx.loadProjectInstructions).toBe(false);
    await h.runtime.stop();
  });
});

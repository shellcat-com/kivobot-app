import { describe, expect, test } from "bun:test";
import { type Harness, harness } from "../runs/test-harness";
import type { CardOutcome } from "./index";

// Master plan 4.6 and 4.7: rules, Always allow, expiry for routine and peer work, cancel on a
// new message, and the waiting rule for cards from KivoBot's tools.

async function startRun(h: Harness, trigger: "user" | "routine" | "peer" = "user") {
  const run =
    trigger === "user"
      ? h.send("hi").run
      : h.runtime.orchestrator.startRun({ botId: h.bot.id, trigger, request: "Do the routine" });
  await h.until(() => h.status(run.id) === "running", "running");
  return run;
}

async function engineApproval(h: Harness, runId: string, detail = "npm test", requestId = "a1") {
  h.engine.last().emit({
    type: "approval_request",
    requestId,
    callId: null,
    toolKind: "shell",
    title: "Run a command",
    detail,
    canAlwaysAllow: true,
  });
  await h.flush();
  return h.store.approvals.listForRun(runId).find((a) => a.requestId === requestId) ?? null;
}

describe("permission rules and Always allow", () => {
  test("Always allow saves a rule for the bot, and the next matching request needs no card", async () => {
    const h = harness();
    const run = await startRun(h);
    const card = await engineApproval(h, run.id);
    expect(card?.status).toBe("pending");
    expect(card?.origin).toBe("engine");
    await h.runtime.orchestrator.respondApproval(card?.id ?? "", "allow_always");
    expect(h.engine.last().approvals.at(-1)).toMatchObject({ decision: "allow_always" });
    const rules = h.runtime.orchestrator.listRules(h.bot.id);
    expect(rules).toMatchObject([{ effect: "allow", toolKind: "shell", prefix: "npm test" }]);
    expect(h.store.auditLog.list(5).map((e) => e.action)).toEqual(
      expect.arrayContaining(["rule.created", "approval.decided"]),
    );

    // The same command with more arguments is answered by the rule.
    const second = await engineApproval(h, run.id, "npm test -- --watch", "a2");
    expect(second).toBeNull();
    expect(h.engine.last().approvals.at(-1)).toEqual({ requestId: "a2", decision: "allow" });
    expect(h.status(run.id)).toBe("running");
    expect(h.store.auditLog.list(1)[0]).toMatchObject({ action: "approval.ruled" });

    // A chained command is not covered: it is a card again.
    const third = await engineApproval(h, run.id, "npm test; rm -rf ~", "a3");
    expect(third?.status).toBe("pending");
    await h.runtime.stop();
  });

  test("a rule for this chat ends with the conversation", async () => {
    const h = harness();
    const run = await startRun(h);
    const card = await engineApproval(h, run.id);
    await h.runtime.orchestrator.respondApproval(card?.id ?? "", "allow_always", undefined, "chat");
    expect(h.runtime.orchestrator.listRules(h.bot.id)).toHaveLength(1);
    h.engine.last().end();
    await h.runtime.orchestrator.whenEnded(run.id);
    await h.runtime.bots.resetConversation(h.bot.id);
    expect(h.runtime.orchestrator.listRules(h.bot.id)).toHaveLength(0);
    await h.runtime.stop();
  });

  test("a card that does not offer Always allow saves no rule", async () => {
    const h = harness();
    const run = await startRun(h);
    h.engine.last().emit({
      type: "approval_request",
      requestId: "x",
      callId: null,
      toolKind: "shell",
      title: "Run",
      detail: "sudo reboot",
      canAlwaysAllow: false,
    });
    await h.flush();
    const card = h.store.approvals.listForRun(run.id)[0];
    await h.runtime.orchestrator.respondApproval(card?.id ?? "", "allow_always");
    expect(h.runtime.orchestrator.listRules(h.bot.id)).toEqual([]);
    await h.runtime.stop();
  });

  test("a deny rule refuses at once, and rules.delete removes a rule with an audit entry", async () => {
    const h = harness();
    h.store.permissionRules.insert({
      id: "r-deny",
      botId: h.bot.id,
      effect: "deny",
      toolKind: "shell",
      prefix: "git push",
      createdAt: new Date(h.clock.now()).toISOString(),
      scope: "bot",
      sessionId: null,
    });
    const run = await startRun(h);
    expect(await engineApproval(h, run.id, "git push origin main")).toBeNull();
    expect(h.engine.last().approvals.at(-1)).toMatchObject({ requestId: "a1", decision: "deny" });
    h.runtime.orchestrator.deleteRule("r-deny");
    expect(h.runtime.orchestrator.listRules(h.bot.id)).toEqual([]);
    expect(h.store.auditLog.list(1)[0]).toMatchObject({ action: "rule.deleted", botId: h.bot.id });
    expect(() => h.runtime.orchestrator.deleteRule("r-deny")).toThrow("not found");
    await h.runtime.stop();
  });
});

describe("expiry", () => {
  test("a routine-triggered approval expires at 30 minutes of fake time and the run ends expired", async () => {
    const h = harness();
    const run = await startRun(h, "routine");
    const card = await engineApproval(h, run.id);
    expect(card?.expiresAt).toBe(new Date(h.clock.now() + 30 * 60_000).toISOString());
    h.clock.advance(30 * 60_000 - 1);
    expect(h.store.approvals.get(card?.id ?? "")?.status).toBe("pending");
    h.clock.advance(1);
    await h.runtime.orchestrator.whenEnded(run.id);
    expect(h.store.approvals.get(card?.id ?? "")?.status).toBe("expired");
    expect(h.status(run.id)).toBe("expired");
    const note = h.chat().at(-1);
    expect(note).toMatchObject({ kind: "note", note: "card_expired", ref: run.id });
    expect(h.store.auditLog.list(5).map((e) => e.action)).toContain("approval.expired");
    expect(h.store.bots.get(h.bot.id)?.status.needsYou).toBe(false);

    // Run again queues the same work once more.
    const before = h.store.runs.listRecent({ limit: 50 }).length;
    const again = h.runtime.orchestrator.runAgain(run.id);
    expect(again.id).not.toBe(run.id);
    expect(again).toMatchObject({ trigger: "routine", request: "Do the routine", attempt: 0 });
    expect(h.store.runs.listRecent({ limit: 50 }).length).toBe(before + 1);
    await h.until(() => h.status(again.id) === "running");
    await h.runtime.stop();
  });

  test("with backgroundCardMinutes at 0, a routine's card never expires", async () => {
    const h = harness({ settings: { backgroundCardMinutes: 0 } });
    const run = await startRun(h, "routine");
    const card = await engineApproval(h, run.id);
    expect(card?.expiresAt).toBeNull();
    h.clock.advance(7 * 24 * 60 * 60_000);
    await h.flush();
    expect(h.store.approvals.get(card?.id ?? "")?.status).toBe("pending");
    expect(h.status(run.id)).toBe("waiting_approval");
    await h.runtime.stop();
  });

  test("a card from a chat waits without limit, and a peer's card uses the setting", async () => {
    const h = harness({ settings: { backgroundCardMinutes: 45 } });
    const chat = await startRun(h);
    const chatCard = await engineApproval(h, chat.id);
    expect(chatCard?.expiresAt).toBeNull();
    h.runtime.orchestrator.stopRun(chat.id);
    await h.runtime.orchestrator.whenEnded(chat.id);
    const peer = await startRun(h, "peer");
    const peerCard = await engineApproval(h, peer.id, "ls", "a9");
    expect(peerCard?.expiresAt).toBe(new Date(h.clock.now() + 45 * 60_000).toISOString());
    await h.runtime.stop();
  });
});

describe("a new message and cards", () => {
  test("a new message cancels the card the run waits on, and runs next", async () => {
    const h = harness();
    const run = await startRun(h);
    const card = await engineApproval(h, run.id);
    const queuedEarlier = h.runtime.orchestrator.startRun({
      botId: h.bot.id,
      trigger: "routine",
      request: "routine work",
    });
    const next = h.send("do this instead");
    await h.runtime.orchestrator.whenEnded(run.id);
    expect(h.store.approvals.get(card?.id ?? "")?.status).toBe("cancelled");
    expect(h.status(run.id)).toBe("cancelled");
    await h.until(() => h.status(next.run.id) === "running", "the new message runs");
    expect(h.status(queuedEarlier.id)).toBe("queued");
    expect(h.chat().some((i) => i.kind === "note" && i.note === "run_stopped")).toBe(true);
    await h.runtime.stop();
  });
});

describe("stop and cards", () => {
  test("a stop cancels the open card at once, so a late Allow is refused and the run ends cancelled", async () => {
    const h = harness();
    const run = await startRun(h);
    const card = await engineApproval(h, run.id);
    h.engine.last().honoursInterrupt = false;
    h.runtime.orchestrator.stopRun(run.id);
    expect(h.store.approvals.get(card?.id ?? "")?.status).toBe("cancelled");
    expect(h.store.bots.get(h.bot.id)?.status.needsYou).toBe(false);
    await expect(
      h.runtime.orchestrator.respondApproval(card?.id ?? "", "allow_once"),
    ).rejects.toThrow("already answered");
    h.engine.last().end("interrupted");
    await h.runtime.orchestrator.whenEnded(run.id);
    expect(h.status(run.id)).toBe("cancelled");
    expect(h.engine.last().approvals).toEqual([]);
    await h.runtime.stop();
  });
});

describe("cards from KivoBot's tools (the waiting rule in 4.7)", () => {
  async function toolCards(h: Harness) {
    const run = await startRun(h);
    const asked = h.runtime.orchestrator.openToolApproval(run.id, {
      toolKind: "mcp",
      title: "Create the routine Morning brief",
      detail: "routine_create Morning brief",
    });
    // A tool card is KivoBot's own; only the save tools say so with `save`.
    expect(asked.approval?.origin).toBe("kivobot");
    expect(h.status(run.id)).toBe("waiting_approval");
    expect(h.store.bots.get(h.bot.id)?.status).toMatchObject({
      state: "waiting_approval",
      needsYou: true,
    });
    // The tool's hold ends after 4 minutes without an answer: the run goes on.
    h.runtime.orchestrator.markActive(run.id);
    expect(h.status(run.id)).toBe("running");
    const question = h.runtime.orchestrator.openToolQuestion(run.id, [
      { id: "when", text: "What time?", options: ["8:00", "9:00"], multi: false },
    ]);
    h.runtime.orchestrator.releaseCard(question.question.id);
    expect(h.status(run.id)).toBe("running");
    h.engine.last().end();
    await h.runtime.orchestrator.whenEnded(run.id);
    expect(h.status(run.id)).toBe("completed");
    return { run, asked, question };
  }

  test("a tool's card stays open after its run has completed", async () => {
    const h = harness();
    const { asked, question } = await toolCards(h);
    expect(h.store.approvals.get(asked.approval?.id ?? "")?.status).toBe("pending");
    expect(h.store.questions.get(question.question.id)?.status).toBe("pending");
    expect(h.store.bots.get(h.bot.id)?.status.needsYou).toBe(true);
    expect(h.runtime.snapshot().approvals).toHaveLength(1);

    // Answered later, the tool hears the decision.
    const outcome: Promise<CardOutcome> = asked.outcome;
    await h.runtime.orchestrator.respondApproval(asked.approval?.id ?? "", "allow_once");
    expect(await outcome).toEqual({ status: "allowed", decision: "allow_once" });
    await h.runtime.stop();
  });

  test("a new message cancels an open question and leaves an open approval", async () => {
    const h = harness();
    const { asked, question } = await toolCards(h);
    const next = h.send("something else");
    expect(await question.outcome).toEqual({ status: "cancelled" });
    expect(h.store.questions.get(question.question.id)?.status).toBe("cancelled");
    expect(h.store.approvals.get(asked.approval?.id ?? "")?.status).toBe("pending");
    await h.until(() => h.status(next.run.id) === "running");
    await h.runtime.stop();
  });

  test("a restart cancels both", async () => {
    const h = harness();
    const { asked, question } = await toolCards(h);
    const after = await h.restart();
    expect(after.store.approvals.get(asked.approval?.id ?? "")?.status).toBe("cancelled");
    expect(after.store.questions.get(question.question.id)?.status).toBe("cancelled");
    expect(after.store.bots.get(h.bot.id)?.status.needsYou).toBe(false);
    await after.runtime.stop();
  });

  test("a tool card on a run that is not active is refused", () => {
    const h = harness();
    expect(() =>
      h.runtime.orchestrator.openToolApproval("nope", { toolKind: "mcp", title: "x", detail: "x" }),
    ).toThrow("not active");
  });

  test("skipRules: a matching allow rule does not answer the card, and it offers no Always allow", async () => {
    const h = harness();
    h.store.permissionRules.insert({
      id: "r-all-other",
      botId: h.bot.id,
      effect: "allow",
      toolKind: "other",
      prefix: null,
      createdAt: new Date(h.clock.now()).toISOString(),
      scope: "bot",
      sessionId: null,
    });
    const run = await startRun(h);
    const spec = { toolKind: "other" as const, title: "Create a bot", detail: "New bot" };
    // Without the option the rule answers at once, with no card.
    expect(h.runtime.orchestrator.openToolApproval(run.id, spec).approval).toBeNull();
    const asked = h.runtime.orchestrator.openToolApproval(run.id, {
      ...spec,
      canAlwaysAllow: true,
      skipRules: true,
    });
    expect(asked.approval).toMatchObject({ status: "pending", canAlwaysAllow: false });
    expect(h.status(run.id)).toBe("waiting_approval");
    await h.runtime.orchestrator.respondApproval(asked.approval?.id ?? "", "allow_once");
    expect(await asked.outcome).toMatchObject({ status: "allowed" });
    await h.runtime.stop();
  });

  test("a stop takes along the tool cards the run still waits on", async () => {
    const h = harness();
    const run = await startRun(h);
    const asked = h.runtime.orchestrator.openToolApproval(run.id, {
      toolKind: "mcp",
      title: "Create a bot",
      detail: "team_create_bot Writer",
    });
    h.runtime.orchestrator.stopRun(run.id);
    expect(await asked.outcome).toEqual({ status: "cancelled" });
    await h.runtime.orchestrator.whenEnded(run.id);
    await h.runtime.stop();
  });
});

describe("review round 1", () => {
  test("deleting a bot cancels its open cards and settles what waits on them", async () => {
    const h = harness();
    const run = await startRun(h);
    const asked = h.runtime.orchestrator.openToolApproval(run.id, {
      toolKind: "mcp",
      title: "Create the routine",
      detail: "routine_create Daily",
    });
    h.runtime.orchestrator.markActive(run.id);
    h.engine.last().end();
    await h.runtime.orchestrator.whenEnded(run.id);
    expect(h.store.approvals.get(asked.approval?.id ?? "")?.status).toBe("pending");

    await h.runtime.bots.delete(h.bot.id);
    const outcome = await Promise.race([
      asked.outcome,
      new Promise((resolve) => setTimeout(() => resolve("still waiting"), 200)),
    ]);
    expect(outcome).toEqual({ status: "cancelled" });
    expect(
      h.events.some(
        (e) =>
          e.type === "approval.updated" &&
          e.approval.id === asked.approval?.id &&
          e.approval.status === "cancelled",
      ),
    ).toBe(true);
    await h.runtime.stop();
  });

  test("an answer is not sent to an engine that has exited: the run fails as engine_exited", async () => {
    const h = harness();
    const run = await startRun(h);
    const session = h.engine.last();
    session.emit({ type: "tool_start", callId: "s", toolKind: "shell", title: "Run", input: {} });
    const card = await engineApproval(h, run.id);
    // The process exits. Its exit is reported, and the run would fail one second later.
    session.exit(1);
    const error = await h.runtime.orchestrator
      .respondApproval(card?.id ?? "", "allow_once")
      .catch((e: { code: string }) => e);
    expect(error).toMatchObject({ code: "engine_unavailable" });
    expect(session.approvals).toEqual([]);
    await h.runtime.orchestrator.whenEnded(run.id);
    expect(h.run(run.id)).toMatchObject({ status: "failed", error: { code: "engine_exited" } });
    expect(h.store.approvals.get(card?.id ?? "")?.status).toBe("cancelled");
    await h.runtime.stop();
  });

  test("the same holds for a question", async () => {
    const h = harness();
    const run = await startRun(h);
    const session = h.engine.last();
    session.emit({ type: "tool_start", callId: "s", toolKind: "shell", title: "Run", input: {} });
    session.emit({
      type: "question_request",
      requestId: "q",
      questions: [{ id: "a", text: "Ok?", options: [], multi: false }],
    });
    await h.until(() => h.status(run.id) === "waiting_user");
    const question = h.store.questions.listForRun(run.id)[0];
    session.exit(1);
    const error = await h.runtime.orchestrator
      .answerQuestion(question?.id ?? "", { a: ["yes"] })
      .catch((e: { code: string }) => e);
    expect(error).toMatchObject({ code: "engine_unavailable" });
    expect(session.answers).toEqual([]);
    await h.runtime.orchestrator.whenEnded(run.id);
    expect(h.store.questions.get(question?.id ?? "")?.status).toBe("cancelled");
    await h.runtime.stop();
  });
});

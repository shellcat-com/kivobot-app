import { describe, expect, test } from "bun:test";
import type { Bot, Item } from "@kivobot/contracts";
import { FakeClock } from "../clock";
import { ScriptedAdapter, type ScriptedSession } from "../runs";
import { type Harness, harness } from "../runs/test-harness";
import { routinesOf } from "../scheduler";
import { testRuntime } from "../testing";
import { attentionOf, SNOOZED_AT_KEY } from ".";

// Snooze and pause for one bot (master plan 4.19) on the scripted engine and a fake clock.

const HOUR = 3_600_000;
const MINUTE = 60_000;

function setup(settings: Parameters<typeof harness>[0] = {}) {
  const h = harness(settings);
  const attention = attentionOf(h.runtime);
  attention.start();
  return { h, a: attention.service, stop: () => attention.stop() };
}

function sessionOf(h: Harness, botId: string): ScriptedSession {
  const session = [...h.engine.sessions, ...h.engineB.sessions]
    .filter((s) => s.ctx.botId === botId)
    .at(-1);
  if (!session) throw new Error("no session");
  return session;
}

function approvalRequest(session: ScriptedSession, requestId = "a1"): void {
  session.emit({
    type: "approval_request",
    requestId,
    callId: null,
    toolKind: "shell",
    title: "Run a command",
    detail: "make build",
    canAlwaysAllow: false,
  });
}

function bot(h: Harness, id = h.bot.id): Bot {
  const found = h.store.bots.get(id);
  if (!found) throw new Error("no bot");
  return found;
}

function wakeNotes(h: Harness, botId = h.bot.id): Array<Extract<Item, { kind: "note" }>> {
  return h
    .chat(botId)
    .filter(
      (i): i is Extract<Item, { kind: "note" }> =>
        i.kind === "note" && i.note === "back_from_snooze",
    );
}

describe("snooze (master plan 4.19)", () => {
  test("a bot snoozed until tomorrow wakes at that time, with a back_from_snooze note", () => {
    const { h, a, stop } = setup();
    const until = h.clock.now() + 24 * HOUR;
    const snoozed = a.snooze(h.bot.id, until);
    expect(snoozed.snoozedUntil).toBe(new Date(until).toISOString());
    expect(h.events.at(-1)).toMatchObject({
      type: "bot.updated",
      bot: { snoozedUntil: snoozed.snoozedUntil },
    });

    h.clock.advance(24 * HOUR - 1);
    expect(bot(h).snoozedUntil).not.toBeNull();
    expect(wakeNotes(h)).toEqual([]);

    h.clock.advance(1);
    expect(bot(h).snoozedUntil).toBeNull();
    expect(wakeNotes(h).map((n) => n.text)).toEqual(["Back from snooze."]);
    expect(h.events.filter((e) => e.type === "bot.updated").at(-1)).toMatchObject({
      bot: { snoozedUntil: null },
    });
    // A woken bot moves back to the top of the roster, which sorts by last activity.
    expect(bot(h).lastActivityAt).toBe(new Date(h.clock.now()).toISOString());
    stop();
  });

  test("a time in the past is refused, and the user's own wake adds no note", () => {
    const { h, a, stop } = setup();
    expect(() => a.snooze(h.bot.id, h.clock.now())).toThrow("Pick a time in the future.");
    a.snooze(h.bot.id, h.clock.now() + HOUR);
    expect(a.wake(h.bot.id, "user").snoozedUntil).toBeNull();
    expect(wakeNotes(h)).toEqual([]);
    // The timer is gone: nothing happens at the old time.
    h.clock.advance(2 * HOUR);
    expect(wakeNotes(h)).toEqual([]);
    stop();
  });

  test("snoozing again moves the wake time", () => {
    const { h, a, stop } = setup();
    a.snooze(h.bot.id, h.clock.now() + HOUR);
    a.snooze(h.bot.id, h.clock.now() + 3 * HOUR);
    h.clock.advance(2 * HOUR);
    expect(bot(h).snoozedUntil).not.toBeNull();
    h.clock.advance(HOUR);
    expect(bot(h).snoozedUntil).toBeNull();
    expect(wakeNotes(h)).toHaveLength(1);
    stop();
  });

  test("a snoozed bot still starts and finishes runs", async () => {
    const { h, a, stop } = setup();
    a.snooze(h.bot.id, h.clock.now() + 24 * HOUR);
    const { run } = h.send("Work while I am away");
    await h.until(() => h.status(run.id) === "running");
    const session = sessionOf(h, h.bot.id);
    session.emit({ type: "text_done", text: "Done." });
    session.end();
    await h.until(() => h.status(run.id) === "completed");
    expect(bot(h).snoozedUntil).not.toBeNull();
    stop();
  });

  test("it wakes at once when a chat approval is raised", async () => {
    const { h, a, stop } = setup();
    a.snooze(h.bot.id, h.clock.now() + 24 * HOUR);
    const { run } = h.send("Build it");
    await h.until(() => h.status(run.id) === "running");
    approvalRequest(sessionOf(h, h.bot.id));
    await h.until(() => h.status(run.id) === "waiting_approval");
    expect(bot(h).snoozedUntil).toBeNull();
    const [note] = wakeNotes(h);
    expect(note?.text).toBe("Back from snooze early: this needs you.");
    const approval = h.store.approvals.listByStatus(["pending"])[0];
    expect(note?.ref).toBe(approval?.id ?? "missing");
    stop();
  });

  test("it wakes at once when a question is asked in a chat run", async () => {
    const { h, a, stop } = setup();
    a.snooze(h.bot.id, h.clock.now() + 24 * HOUR);
    const { run } = h.send("Ask me");
    await h.until(() => h.status(run.id) === "running");
    sessionOf(h, h.bot.id).emit({
      type: "question_request",
      requestId: "q1",
      questions: [{ id: "q", text: "Which one?", options: ["A", "B"], multi: false }],
    });
    await h.until(() => h.status(run.id) === "waiting_user");
    expect(bot(h).snoozedUntil).toBeNull();
    stop();
  });

  test("it wakes when a run fails", async () => {
    const { h, a, stop } = setup();
    a.snooze(h.bot.id, h.clock.now() + 24 * HOUR);
    const run = h.runtime.orchestrator.startRun({
      botId: h.bot.id,
      trigger: "routine",
      request: "Check the build",
    });
    await h.until(() => h.status(run.id) === "running");
    sessionOf(h, h.bot.id).end("failed", "boom");
    await h.until(() => h.status(run.id) === "failed");
    expect(bot(h).snoozedUntil).toBeNull();
    expect(wakeNotes(h).map((n) => [n.text, n.ref])).toEqual([
      ["Back from snooze early: a run failed.", run.id],
    ]);
    stop();
  });

  test("a routine's card does not wake it, and its clock stops while the bot is snoozed", async () => {
    const { h, a, stop } = setup({ settings: { backgroundCardMinutes: 30 } });
    a.snooze(h.bot.id, h.clock.now() + 2 * HOUR);
    const run = h.runtime.orchestrator.startRun({
      botId: h.bot.id,
      trigger: "routine",
      request: "Clean up",
    });
    await h.until(() => h.status(run.id) === "running");
    approvalRequest(sessionOf(h, h.bot.id));
    await h.until(() => h.status(run.id) === "waiting_approval");
    expect(bot(h).snoozedUntil).not.toBeNull();
    const card = h.store.approvals.listByStatus(["pending"])[0];
    if (!card) throw new Error("no card");
    const openedAt = h.clock.now();
    expect(card.expiresAt).toBe(new Date(openedAt + 30 * MINUTE).toISOString());

    // 30 minutes pass while snoozed: the card would have expired, but its clock stopped.
    h.clock.advance(31 * MINUTE);
    await h.flush();
    expect(h.store.approvals.get(card.id)?.status).toBe("pending");
    expect(h.status(run.id)).toBe("waiting_approval");

    // The bot wakes at its time. The card gets the full 30 minutes from now.
    h.clock.advance(2 * HOUR - 31 * MINUTE);
    expect(bot(h).snoozedUntil).toBeNull();
    const wokeAt = h.clock.now();
    expect(h.store.approvals.get(card.id)?.expiresAt).toBe(
      new Date(wokeAt + 30 * MINUTE).toISOString(),
    );
    h.clock.advance(29 * MINUTE);
    await h.flush();
    expect(h.store.approvals.get(card.id)?.status).toBe("pending");
    h.clock.advance(2 * MINUTE);
    await h.until(() => h.status(run.id) === "expired", "the card to expire");
    expect(h.store.approvals.get(card.id)?.status).toBe("expired");
    stop();
  });

  test("a card opened before the snooze keeps the time it had left", async () => {
    const { h, a, stop } = setup({ settings: { backgroundCardMinutes: 30 } });
    const run = h.runtime.orchestrator.startRun({
      botId: h.bot.id,
      trigger: "peer",
      request: "Help Scout",
    });
    await h.until(() => h.status(run.id) === "running");
    approvalRequest(sessionOf(h, h.bot.id));
    await h.until(() => h.status(run.id) === "waiting_approval");
    const card = h.store.approvals.listByStatus(["pending"])[0];
    if (!card) throw new Error("no card");
    h.clock.advance(10 * MINUTE);
    a.snooze(h.bot.id, h.clock.now() + HOUR);
    h.clock.advance(HOUR);
    expect(bot(h).snoozedUntil).toBeNull();
    // 20 minutes were left when the snooze began.
    expect(h.store.approvals.get(card.id)?.expiresAt).toBe(
      new Date(h.clock.now() + 20 * MINUTE).toISOString(),
    );
    h.clock.advance(19 * MINUTE);
    await h.flush();
    expect(h.store.approvals.get(card.id)?.status).toBe("pending");
    h.clock.advance(2 * MINUTE);
    await h.until(() => h.status(run.id) === "expired", "the card to expire");
    stop();
  });
});

describe("pause for one bot (master plan 4.19)", () => {
  test("a paused bot starts no queued run, and resuming starts the queue", async () => {
    const { h, a, stop } = setup();
    const paused = a.setPaused(h.bot.id, true);
    expect(paused.paused).toBe(true);
    expect(h.events.at(-1)).toMatchObject({ type: "bot.updated", bot: { paused: true } });

    const { item, run } = h.send("Do this later");
    await h.flush();
    expect(h.status(run.id)).toBe("queued");
    expect(item).toMatchObject({ kind: "user_message", queued: true });

    // Another bot is not held.
    const scout = h.newBot("Scout");
    const other = h.send("Go", { botId: scout.id }).run;
    await h.until(() => h.status(other.id) === "running");

    a.setPaused(h.bot.id, false);
    expect(h.events.filter((e) => e.type === "bot.updated").at(-1)).toMatchObject({
      bot: { id: h.bot.id, paused: false },
    });
    await h.until(() => h.status(run.id) === "running", "the queued run to start");
    stop();
  });

  test("a run that is already active continues", async () => {
    const { h, a, stop } = setup();
    const { run } = h.send("Long job");
    await h.until(() => h.status(run.id) === "running");
    a.setPaused(h.bot.id, true);
    const session = sessionOf(h, h.bot.id);
    session.emit({ type: "text_done", text: "Finished." });
    session.end();
    await h.until(() => h.status(run.id) === "completed");
    stop();
  });

  test("a paused bot's active run starts no helper until Resume (master plan 4.20)", async () => {
    const { h, a, stop } = setup();
    const { run: parent } = h.send("Use a helper");
    await h.until(() => h.status(parent.id) === "running");
    h.runtime.orchestrator.markWaiting(parent.id);
    a.setPaused(h.bot.id, true);
    const child = h.runtime.orchestrator.startRun({
      botId: h.bot.id,
      trigger: "helper",
      request: "Run the tests and report.",
      parentRunId: parent.id,
      helper: {
        connectionId: "mock-b",
        model: "mock-b-fast",
        effort: null,
        role: "do",
        title: "Check the tests",
        mayChangeFiles: false,
      },
      session: {
        connectionId: "mock-b",
        model: "mock-b-fast",
        effort: null,
        instructions: "You are a helper agent.",
      },
    });
    await h.flush();
    expect(h.status(child.id)).toBe("queued");
    // The run that was already active goes on.
    expect(h.status(parent.id)).toBe("running");

    a.setPaused(h.bot.id, false);
    await h.until(() => h.status(child.id) === "running", "the helper to start");
    stop();
  });

  test("a paused bot skips a due routine", async () => {
    const clock = new FakeClock("2026-11-23T08:00:00.000Z");
    const { h, a, stop } = setup({ clock });
    const r = routinesOf(h.runtime);
    const routine = r.service.create(h.bot.id, {
      name: "Morning brief",
      instruction: "Sum up yesterday.",
      schedule: { kind: "cron", expr: "0 9 * * *", tz: "UTC" },
    });
    r.start();
    a.setPaused(h.bot.id, true);
    clock.advance(HOUR);
    expect(h.store.runs.listRecent({ limit: 10 }).filter((x) => x.trigger === "routine")).toEqual(
      [],
    );
    expect(h.store.routineRuns.list(routine.id, 5)[0]).toMatchObject({
      status: "skipped",
      note: "Kivo is paused.",
    });
    r.stop();
    stop();
  });
});

describe("after a restart (master plan 4.19)", () => {
  test("a snooze whose time passed ends, and a pause is still in force", async () => {
    const h = harness();
    const first = attentionOf(h.runtime);
    first.start();
    const scout = h.newBot("Scout");
    first.service.snooze(h.bot.id, h.clock.now() + HOUR);
    first.service.snooze(scout.id, h.clock.now() + 5 * HOUR);
    const snoozedAt = h.clock.now();
    first.service.setPaused(h.bot.id, true);
    expect(JSON.parse(h.store.meta.get(SNOOZED_AT_KEY) ?? "{}")).toEqual({
      [h.bot.id]: snoozedAt,
      [scout.id]: snoozedAt,
    });
    const { run } = h.send("Queued while paused");
    await h.flush();
    expect(h.status(run.id)).toBe("queued");
    first.stop();
    await h.runtime.stop();

    // The daemon was off for two hours.
    const clock = new FakeClock(h.clock.now() + 2 * HOUR);
    const engine = new ScriptedAdapter();
    const t = testRuntime({
      store: h.store,
      clock,
      adapters: { "mock-a": engine, "mock-b": new ScriptedAdapter() },
    });
    const attention = attentionOf(t.runtime);
    t.runtime.start();
    attention.start();
    await h.flush();

    const kivo = t.store.bots.get(h.bot.id);
    expect(kivo?.snoozedUntil).toBeNull();
    expect(kivo?.paused).toBe(true);
    expect(t.store.runs.get(run.id)?.status).toBe("queued");
    const notes = t.store.items
      .history(h.bot.id, { limit: 50, mainChatOnly: true })
      .items.filter((i) => i.kind === "note" && i.note === "back_from_snooze");
    expect(notes).toHaveLength(1);
    // Scout's snooze has three hours left, and its start is the one from before the restart.
    expect(t.store.bots.get(scout.id)?.snoozedUntil).not.toBeNull();
    expect(JSON.parse(t.store.meta.get(SNOOZED_AT_KEY) ?? "{}")).toEqual({
      [scout.id]: snoozedAt,
    });
    clock.advance(3 * HOUR);
    expect(t.store.bots.get(scout.id)?.snoozedUntil).toBeNull();
    expect(t.store.meta.get(SNOOZED_AT_KEY)).toBeNull();

    attention.service.setPaused(h.bot.id, false);
    for (let i = 0; i < 400 && t.store.runs.get(run.id)?.status !== "running"; i++) {
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    expect(t.store.runs.get(run.id)?.status).toBe("running");
    attention.stop();
    await t.runtime.stop();
  });

  test("a snoozed bot's card has the same time left after the service starts again", async () => {
    const h = harness({ settings: { backgroundCardMinutes: 30 } });
    const first = attentionOf(h.runtime);
    first.start();
    const run = h.runtime.orchestrator.startRun({
      botId: h.bot.id,
      trigger: "peer",
      request: "Help Scout",
    });
    await h.until(() => h.status(run.id) === "running");
    approvalRequest(sessionOf(h, h.bot.id));
    await h.until(() => h.status(run.id) === "waiting_approval");
    const card = h.store.approvals.listByStatus(["pending"])[0];
    if (!card) throw new Error("no card");
    // 20 minutes are left when the snooze begins.
    h.clock.advance(10 * MINUTE);
    first.service.snooze(h.bot.id, h.clock.now() + 2 * HOUR);
    h.clock.advance(30 * MINUTE);
    await h.flush();
    expect(h.store.approvals.get(card.id)?.status).toBe("pending");
    first.stop();

    // A new service reads the snooze start from the store.
    const second = attentionOf(h.runtime);
    expect(second.service).not.toBe(first.service);
    second.start();
    h.clock.advance(90 * MINUTE);
    expect(bot(h).snoozedUntil).toBeNull();
    expect(h.store.approvals.get(card.id)?.expiresAt).toBe(
      new Date(h.clock.now() + 20 * MINUTE).toISOString(),
    );
    h.clock.advance(19 * MINUTE);
    await h.flush();
    expect(h.store.approvals.get(card.id)?.status).toBe("pending");
    h.clock.advance(2 * MINUTE);
    await h.until(() => h.status(run.id) === "expired", "the card to expire");
    second.stop();
  });
});

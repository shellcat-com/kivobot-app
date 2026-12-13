import { describe, expect, test } from "bun:test";
import { type Harness, harness } from "./test-harness";

// Master plan 4.5: stop with a grace period, the watchdog, the crash retry, startup recovery,
// idle sessions, keep-awake, and a session with a foreign MCP server.

async function running(h: Harness, text = "hi") {
  const sent = h.send(text);
  await h.until(() => h.status(sent.run.id) === "running", "running");
  return sent;
}

describe("stop", () => {
  test("stop asks the engine to interrupt; the turn ends as cancelled and the session stays", async () => {
    const h = harness();
    const { run } = await running(h);
    h.runtime.orchestrator.stopRun(run.id);
    await h.runtime.orchestrator.whenEnded(run.id);
    expect(h.status(run.id)).toBe("cancelled");
    expect(h.engine.last().interrupts).toBe(1);
    expect(h.engine.last().disposed).toBe(false);
    expect(h.chat().at(-1)).toMatchObject({ kind: "note", note: "run_stopped" });
    expect(h.store.sessions.get(h.run(run.id).sessionId ?? "")?.endedAt).toBeNull();
    await h.runtime.stop();
  });

  test("a turn that ignores the stop is killed by process group after 5 seconds; the session id is kept", async () => {
    const h = harness();
    h.engine.nextGroup = 7001;
    h.ports.inspector.add(7001, h.clock.now());
    const { run } = await running(h);
    const session = h.engine.last();
    session.honoursInterrupt = false;
    expect(h.store.engineProcesses.list()).toMatchObject([{ pid: 7001 }]);
    h.runtime.orchestrator.stopRun(run.id);
    h.clock.advance(4_999);
    await h.flush();
    expect(h.status(run.id)).toBe("running");
    h.clock.advance(1);
    await h.runtime.orchestrator.whenEnded(run.id);
    expect(h.status(run.id)).toBe("cancelled");
    expect(h.ports.inspector.killed).toEqual([7001]);
    expect(session.disposed).toBe(true);
    expect(h.store.engineProcesses.list()).toEqual([]);

    // The next run resumes the same engine session.
    const sessionId = h.run(run.id).sessionId;
    const next = h.send("again");
    await h.until(() => h.status(next.run.id) === "running");
    expect(h.run(next.run.id).sessionId).toBe(sessionId);
    expect(h.engine.last().ctx.resumeId).toBe(`scripted-${h.bot.id}`);
    await h.runtime.stop();
  });
});

describe("the watchdog", () => {
  test("5 minutes with no event marks the bot Blocked, and the next event clears it", async () => {
    const h = harness();
    const { run } = await running(h);
    h.clock.advance(5 * 60_000 - 1);
    expect(h.store.bots.get(h.bot.id)?.status.state).toBe("thinking");
    h.clock.advance(1);
    expect(h.store.bots.get(h.bot.id)?.status).toMatchObject({
      state: "blocked",
      activity: "No word from the engine for 5 minutes",
    });
    expect(h.live.some((e) => e.type === "bot.activity" && e.state === "blocked")).toBe(true);
    h.engine.last().emit({ type: "text_delta", text: "still here" });
    await h.flush();
    expect(h.store.bots.get(h.bot.id)?.status.state).toBe("thinking");
    expect(h.status(run.id)).toBe("running");
    await h.runtime.stop();
  });

  test("a run fails after the run timeout, and a routine after the routine timeout", async () => {
    const h = harness({ settings: { runTimeoutMinutes: 30, routineTimeoutMinutes: 15 } });
    const { run } = await running(h);
    const other = h.newBot("Scout", "mock-b");
    const routine = h.runtime.orchestrator.startRun({
      botId: other.id,
      trigger: "routine",
      request: "Morning brief",
    });
    await h.until(() => h.status(routine.id) === "running");
    for (let minute = 0; minute < 15; minute++) {
      h.clock.advance(60_000);
      h.engine.last().emit({ type: "text_delta", text: "." });
      h.engineB.last().emit({ type: "text_delta", text: "." });
      await h.flush();
    }
    await h.runtime.orchestrator.whenEnded(routine.id);
    expect(h.run(routine.id)).toMatchObject({ status: "failed", error: { code: "timeout" } });
    expect(h.status(run.id)).toBe("running");
    for (let minute = 15; minute < 30; minute++) {
      h.clock.advance(60_000);
      h.engine.last().emit({ type: "text_delta", text: "." });
      await h.flush();
    }
    await h.runtime.orchestrator.whenEnded(run.id);
    expect(h.run(run.id)).toMatchObject({ status: "failed", error: { code: "timeout" } });
    expect(h.chat().at(-1)).toMatchObject({ kind: "note", note: "run_failed", ref: "timeout" });
    await h.runtime.stop();
  });

  test("time spent waiting on a card does not count toward the timeout", async () => {
    const h = harness({ settings: { runTimeoutMinutes: 10 } });
    const { run } = await running(h);
    h.engine.last().emit({
      type: "question_request",
      requestId: "q",
      questions: [{ id: "a", text: "Ok?", options: [], multi: false }],
    });
    await h.until(() => h.status(run.id) === "waiting_user");
    h.clock.advance(2 * 60 * 60_000);
    await h.flush();
    expect(h.status(run.id)).toBe("waiting_user");
    expect(h.store.bots.get(h.bot.id)?.status.state).toBe("waiting_user");
    await h.runtime.stop();
  });
});

describe("crash handling", () => {
  test("a crash before any tool retries once, and the retry can complete", async () => {
    const h = harness();
    const { run } = await running(h);
    const first = h.engine.last();
    first.emit({
      type: "tool_start",
      callId: "r",
      toolKind: "file_read",
      title: "Read",
      input: {},
    });
    first.crash();
    await h.until(() => h.engine.sessions.length === 2, "a second session");
    const second = h.engine.last();
    await h.until(() => second.turns.length === 1);
    expect(second.turns[0]?.text).toBe("hi");
    expect(h.status(run.id)).toBe("running");
    second.end();
    await h.runtime.orchestrator.whenEnded(run.id);
    expect(h.run(run.id)).toMatchObject({ status: "completed", attempt: 1 });
    await h.runtime.stop();
  });

  test("a crash after a shell tool started does not retry", async () => {
    const h = harness();
    const { run } = await running(h);
    h.engine.last().emit({
      type: "tool_start",
      callId: "s",
      toolKind: "shell",
      title: "Run make",
      input: {},
    });
    await h.flush();
    h.engine.last().crash();
    await h.runtime.orchestrator.whenEnded(run.id);
    expect(h.engine.sessions).toHaveLength(1);
    expect(h.run(run.id)).toMatchObject({
      status: "failed",
      attempt: 0,
      error: { code: "engine_exited" },
    });
    await h.runtime.stop();
  });

  test("a second crash fails the run: there is one retry only", async () => {
    const h = harness();
    const { run } = await running(h);
    h.engine.last().crash();
    await h.until(() => h.engine.sessions.length === 2 && h.engine.last().turns.length === 1);
    h.engine.last().crash();
    await h.runtime.orchestrator.whenEnded(run.id);
    expect(h.run(run.id)).toMatchObject({ status: "failed", attempt: 1 });
    expect(h.store.bots.get(h.bot.id)?.status.state).toBe("error");
    await h.runtime.stop();
  });

  test("an engine process that exits without ending the turn fails the run after one second", async () => {
    const h = harness();
    const { run } = await running(h);
    h.engine
      .last()
      .emit({ type: "tool_start", callId: "m", toolKind: "mcp", title: "x", input: {} });
    await h.flush();
    h.engine.last().exit(9);
    h.clock.advance(1_000);
    await h.runtime.orchestrator.whenEnded(run.id);
    expect(h.run(run.id).error?.code).toBe("engine_exited");
    await h.runtime.stop();
  });

  test("a foreign MCP server fails the run with a clear note and closes that session", async () => {
    const h = harness();
    const { run } = await running(h);
    const session = h.engine.last();
    session.end("failed", "foreign_mcp");
    await h.runtime.orchestrator.whenEnded(run.id);
    expect(h.run(run.id)).toMatchObject({ status: "failed", error: { code: "foreign_mcp" } });
    expect(h.chat().at(-1)).toMatchObject({ kind: "note", note: "run_failed", ref: "foreign_mcp" });
    expect(session.disposed).toBe(true);
    expect(h.engine.sessions).toHaveLength(1);
    await h.runtime.stop();
  });
});

describe("startup recovery", () => {
  test("queued runs resume, active runs become interrupted with a note, leftovers are killed", async () => {
    const h = harness();
    h.engine.nextGroup = 8100;
    h.ports.inspector.add(8100, h.clock.now());
    const { run } = await running(h);
    const queued = h.send("after the restart");
    expect(h.status(queued.run.id)).toBe("queued");
    // After a crash the record stays: a clean stop would have ended the session and removed it.
    const records = h.store.engineProcesses.list();
    expect(records).toMatchObject([{ pid: 8100, startKey: `start-${h.clock.now()}` }]);
    const ports = h.ports;
    ports.inspector.add(8100, h.clock.now());
    const after = await h.restart({ ports }, () => {
      for (const record of records) h.store.engineProcesses.insert(record);
    });
    expect(after.status(run.id)).toBe("interrupted");
    expect(after.store.items.listForRun(run.id).filter((i) => i.kind === "note")).toMatchObject([
      { note: "run_interrupted" },
    ]);
    expect(ports.inspector.killed).toEqual([8100]);
    expect(after.store.engineProcesses.list()).toEqual([]);
    await after.until(() => after.status(queued.run.id) === "running", "queued run resumes");
    await after.runtime.stop();
  });

  test("after a restart, no interrupted run is ever started again", async () => {
    const h = harness();
    const { run } = await running(h);
    let after = await h.restart();
    for (let i = 0; i < 3; i++) {
      after.runtime.orchestrator.pump();
      after = await after.restart();
    }
    const started = after.events.filter(
      (e) => e.type === "run.updated" && e.run.id === run.id && e.run.status === "starting",
    );
    expect(started).toEqual([]);
    expect(after.status(run.id)).toBe("interrupted");
    expect(() => after.runtime.orchestrator.runAgain("missing")).toThrow();
    await after.runtime.stop();
  });

  test("a leftover whose pid now names another process is left alone", async () => {
    const h = harness();
    h.engine.nextGroup = 8200;
    h.ports.inspector.add(8200, h.clock.now());
    await running(h);
    const records = h.store.engineProcesses.list();
    const ports = h.ports;
    const after = await h.restart({ ports }, () => {
      for (const record of records) h.store.engineProcesses.insert(record);
      // The engine died and the pid was given to an unrelated process.
      ports.inspector.exit(8200);
      ports.inspector.add(8200, h.clock.now() + 1_000);
    });
    expect(ports.inspector.killed).toEqual([]);
    expect(ports.inspector.processes.has(8200)).toBe(true);
    await after.runtime.stop();
  });
});

describe("idle sessions and keep-awake", () => {
  test("an idle engine session is stopped after the idle setting and resumed on the next message", async () => {
    const h = harness({ settings: { idleEngineSeconds: 120 } });
    const { run } = await running(h);
    h.engine.last().end();
    await h.runtime.orchestrator.whenEnded(run.id);
    const session = h.engine.last();
    h.clock.advance(119_000);
    expect(session.disposed).toBe(false);
    h.clock.advance(1_000);
    await h.flush();
    expect(session.disposed).toBe(true);
    const next = h.send("again");
    await h.until(() => h.status(next.run.id) === "running");
    expect(h.engine.sessions).toHaveLength(2);
    expect(h.engine.last().ctx.resumeId).toBe(`scripted-${h.bot.id}`);
    expect(h.run(next.run.id).sessionId).toBe(h.run(run.id).sessionId);
    await h.runtime.stop();
  });

  test("a session in use is not stopped by the idle timer", async () => {
    const h = harness({ settings: { idleEngineSeconds: 30 } });
    const first = await running(h);
    h.engine.last().end();
    await h.runtime.orchestrator.whenEnded(first.run.id);
    h.clock.advance(20_000);
    await running(h, "second");
    h.clock.advance(60_000);
    expect(h.engine.last().disposed).toBe(false);
    await h.runtime.stop();
  });

  test("caffeinate is held while any run is active, and not when the setting is off", async () => {
    const h = harness();
    expect(h.ports.keepAwake.holding).toBe(false);
    const { run } = await running(h);
    expect(h.ports.keepAwake.holding).toBe(true);
    h.engine.last().end();
    await h.runtime.orchestrator.whenEnded(run.id);
    expect(h.ports.keepAwake.holding).toBe(false);

    const again = await running(h, "two");
    h.settings({ keepAwake: false });
    expect(h.ports.keepAwake.holding).toBe(false);
    h.settings({ keepAwake: true });
    expect(h.ports.keepAwake.holding).toBe(true);
    h.engine.last().end();
    await h.runtime.orchestrator.whenEnded(again.run.id);
    expect(h.ports.keepAwake.holding).toBe(false);
    await h.runtime.stop();
  });
});

describe("the turn context and the prompt", () => {
  test("each turn gets a context block in tags, with lines from registered providers", async () => {
    const h = harness();
    h.runtime.orchestrator.addContextProvider((run) =>
      run.trigger === "user" ? { lines: ["The answer from Researcher is below."] } : null,
    );
    h.runtime.orchestrator.addContextProvider(() => ({ memoryChanges: [{ scope: "user" }] }));
    h.runtime.orchestrator.addContextProvider(() => {
      throw new Error("a broken provider is skipped");
    });
    await running(h);
    const turn = h.engine.last().turns[0];
    expect(turn?.text).toBe("hi");
    expect(turn?.context).toStartWith("<kivobot-context>\nTime: ");
    expect(turn?.context).toContain("Trigger: user.");
    expect(turn?.context).toContain("The answer from Researcher is below.");
    expect(turn?.context).toContain("The shared user file changed outside this chat.");
    expect(turn?.context).toEndWith("</kivobot-context>");
    await h.runtime.stop();
  });

  test("the session's instructions are the prompt of 4.12, with the team and the bot's own instructions", async () => {
    const h = harness();
    h.newBot("Researcher", "mock-b");
    h.runtime.bots.update({ id: h.bot.id, instructions: "Answer in one line." });
    await running(h);
    const instructions = h.engine.last().ctx.instructions;
    expect(instructions).toStartWith("You are Kivo, an AI teammate of the user.");
    expect(instructions).toContain("- Researcher: no job set yet");
    expect(instructions).toContain("\nInstructions\nAnswer in one line.");
    expect(instructions).toContain("\nHelpers\n");
    expect(h.engine.last().ctx.mcp.token).toMatch(/^token-/);
    expect(h.support.tokens.get(h.engine.last().ctx.mcp.token)?.scope).toBe("bot");
    await h.runtime.stop();
  });
});

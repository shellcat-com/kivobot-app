import { describe, expect, test } from "bun:test";
import { harness } from "./test-harness";

// Master plan 4.5: one queue per bot, the global cap, waiting runs, Pause all, Stop all, the
// memory-pressure hold, and the list of gates.

describe("the queue and the cap", () => {
  test("with a cap of 2 and three bots, the third run waits and starts when a slot frees", async () => {
    const h = harness({ settings: { maxConcurrentRuns: 2 } });
    const b2 = h.newBot("Researcher", "mock-a");
    const b3 = h.newBot("Scout", "mock-b");
    const r1 = h.send("one");
    const r2 = h.send("two", { botId: b2.id });
    const r3 = h.send("three", { botId: b3.id });
    await h.until(() => h.status(r1.run.id) === "running" && h.status(r2.run.id) === "running");
    expect(r3.item).toMatchObject({ queued: true });
    expect(h.status(r3.run.id)).toBe("queued");
    const first = h.engine.sessions.find((s) => s.ctx.botId === h.bot.id);
    first?.end();
    await h.runtime.orchestrator.whenEnded(r1.run.id);
    await h.until(() => h.status(r3.run.id) === "running", "third run");
    expect(h.runtime.orchestrator.queueState()).toEqual({ active: 2, queued: 0 });
    await h.runtime.stop();
  });

  test("one run per bot: a message sent during a run is queued and runs after it", async () => {
    const h = harness();
    const first = h.send("one");
    await h.until(() => h.status(first.run.id) === "running");
    const second = h.send("two");
    expect(second.item).toMatchObject({ queued: true });
    expect(h.status(second.run.id)).toBe("queued");
    h.engine.last().end();
    await h.until(() => h.status(second.run.id) === "running");
    expect(h.store.items.get(second.item.id)).toMatchObject({ queued: false });
    expect(h.engine.last().turns.at(-1)?.text).toBe("two");
    await h.runtime.stop();
  });

  test("chat.send with sendNow stops the active run and starts ahead of the queue", async () => {
    const h = harness();
    const first = h.send("one");
    await h.until(() => h.status(first.run.id) === "running");
    const queued = h.send("queued behind");
    const now = h.send("urgent", { sendNow: true });
    await h.runtime.orchestrator.whenEnded(first.run.id);
    expect(h.status(first.run.id)).toBe("cancelled");
    await h.until(() => h.status(now.run.id) === "running", "sendNow run");
    expect(h.status(queued.run.id)).toBe("queued");
    expect(h.engine.last().turns.at(-1)?.text).toBe("urgent");
    await h.runtime.stop();
  });

  test("with a cap of 1, a waiting run lets a second run start, and it continues when that run ends", async () => {
    const h = harness({ settings: { maxConcurrentRuns: 1 } });
    const other = h.newBot("Scout", "mock-b");
    const first = h.send("ask a teammate");
    await h.until(() => h.status(first.run.id) === "running");
    const second = h.send("hello", { botId: other.id });
    expect(h.status(second.run.id)).toBe("queued");

    expect(h.runtime.orchestrator.markWaiting(first.run.id)).toBe(true);
    await h.until(() => h.status(second.run.id) === "running", "second run");
    expect(h.runtime.orchestrator.queueState().active).toBe(1);

    // The answer comes back: the first run continues at once, above the cap.
    expect(h.runtime.orchestrator.markActive(first.run.id)).toBe(true);
    expect(h.runtime.orchestrator.queueState().active).toBe(2);
    const third = h.send("and this", { botId: h.newBot("Coder", "mock-a").id });
    await h.flush();
    expect(h.status(third.run.id)).toBe("queued");

    h.engineB.last().end();
    await h.runtime.orchestrator.whenEnded(second.run.id);
    await h.flush();
    // Still at the cap with the first run working: the third one waits.
    expect(h.status(third.run.id)).toBe("queued");
    h.engine.sessions.find((s) => s.ctx.botId === h.bot.id)?.end();
    await h.runtime.orchestrator.whenEnded(first.run.id);
    await h.until(() => h.status(third.run.id) === "running", "third run");
    await h.runtime.stop();
  });

  test("markWaiting and markActive on a run that is not active say so", () => {
    const h = harness();
    expect(h.runtime.orchestrator.markWaiting("nope")).toBe(false);
    expect(h.runtime.orchestrator.markActive("nope")).toBe(false);
  });
});

describe("Pause all and Stop all", () => {
  test("with Pause all on, a queued run stays queued and starts when it is turned off", async () => {
    const h = harness({ settings: { paused: true } });
    const { run, item } = h.send("hi");
    expect(item).toMatchObject({ queued: true });
    await h.flush();
    expect(h.status(run.id)).toBe("queued");
    h.settings({ paused: false });
    await h.until(() => h.status(run.id) === "running");
    await h.runtime.stop();
  });

  test("Pause all lets active runs continue", async () => {
    const h = harness();
    const { run } = h.send("hi");
    await h.until(() => h.status(run.id) === "running");
    h.settings({ paused: true });
    h.engine.last().end();
    await h.runtime.orchestrator.whenEnded(run.id);
    expect(h.status(run.id)).toBe("completed");
  });

  test("app.stopAll ends every active run as cancelled and returns the count", async () => {
    const h = harness();
    const other = h.newBot("Scout", "mock-b");
    const a = h.send("one");
    const b = h.send("two", { botId: other.id });
    await h.until(() => h.status(a.run.id) === "running" && h.status(b.run.id) === "running");
    const queued = h.send("three");
    expect(h.runtime.orchestrator.stopAll()).toBe(2);
    await h.runtime.orchestrator.whenEnded(a.run.id);
    await h.runtime.orchestrator.whenEnded(b.run.id);
    expect(h.status(a.run.id)).toBe("cancelled");
    expect(h.status(b.run.id)).toBe("cancelled");
    // Stop all is not Pause all: queued work goes on.
    await h.until(() => h.status(queued.run.id) === "running");
    await h.runtime.stop();
  });
});

describe("the memory-pressure hold", () => {
  test("at level 4 a queued run stays queued, idle sessions are disposed, and it starts when pressure drops", async () => {
    const h = harness();
    const first = h.send("one");
    await h.until(() => h.status(first.run.id) === "running");
    h.engine.last().end();
    await h.runtime.orchestrator.whenEnded(first.run.id);
    const idle = h.engine.last();
    expect(idle.disposed).toBe(false);

    // A second bot whose run would start a new engine process.
    const other = h.newBot("Scout", "mock-b");
    h.ports.pressure.value = 4;
    h.runtime.supervisor.refreshPressure();
    const held = h.send("two", { botId: other.id });
    await h.flush();
    expect(h.status(held.run.id)).toBe("queued");
    expect(idle.disposed).toBe(true);
    expect(
      h.events.some((e) => e.type === "notice" && e.text.startsWith("Waiting for memory")),
    ).toBe(true);
    expect(h.store.bots.get(other.id)?.status.activity).toBe("Waiting for memory");

    h.ports.pressure.value = 2;
    h.clock.advance(15_000);
    await h.until(() => h.status(held.run.id) === "running", "held run");
    expect(h.store.bots.get(other.id)?.status.activity).toBeNull();
    await h.runtime.stop();
  });

  test("a run that reuses a live engine session is not held", async () => {
    const h = harness();
    const first = h.send("one");
    await h.until(() => h.status(first.run.id) === "running");
    h.engine.last().end();
    await h.runtime.orchestrator.whenEnded(first.run.id);
    h.ports.pressure.value = 4;
    h.runtime.supervisor.refreshPressure();
    const second = h.send("two");
    await h.until(() => h.status(second.run.id) === "running");
    expect(h.engine.sessions).toHaveLength(1);
    await h.runtime.stop();
  });
});

describe("gates", () => {
  test("a later task adds a gate without editing the orchestrator", async () => {
    const h = harness();
    const paused = new Set<string>([h.bot.id]);
    const remove = h.runtime.orchestrator.addGate({
      name: "bot_paused",
      check: (run) => (paused.has(run.botId) ? { reason: "This bot is paused." } : null),
    });
    const other = h.newBot("Scout", "mock-b");
    const held = h.send("hi");
    const free = h.send("hello", { botId: other.id });
    await h.until(() => h.status(free.run.id) === "running");
    expect(h.status(held.run.id)).toBe("queued");
    paused.delete(h.bot.id);
    h.runtime.orchestrator.pump();
    await h.until(() => h.status(held.run.id) === "running");
    remove();
    await h.runtime.stop();
  });
});

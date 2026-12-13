import { describe, expect, test } from "bun:test";
import { START_HOOK_MS } from ".";
import { harness } from "./test-harness";

// Start hooks (M2, T39): a bot's own run waits for them before its engine starts, at most
// 30 seconds, and a stop ends the wait at once.

/** A hook that finishes only when the test says so, or when its wait is aborted. */
function slowHook() {
  const seen: Array<{ runId: string; reason: unknown }> = [];
  let release = () => {};
  const done = new Promise<void>((resolve) => {
    release = resolve;
  });
  const hook = async (run: { id: string }, _bot: unknown, signal: AbortSignal) => {
    await Promise.race([
      done,
      new Promise<void>((resolve) =>
        signal.addEventListener("abort", () => resolve(), { once: true }),
      ),
    ]);
    seen.push({ runId: run.id, reason: signal.aborted ? signal.reason : null });
  };
  return { hook, seen, release: () => release() };
}

describe("start hooks", () => {
  test("the run waits for the hook, then starts", async () => {
    const h = harness();
    const slow = slowHook();
    h.runtime.orchestrator.addStartHook(slow.hook);
    const { run } = h.send("hello");
    await h.flush();
    expect(h.status(run.id)).toBe("starting");
    expect(h.engine.sessions).toHaveLength(0);
    slow.release();
    await h.until(() => h.status(run.id) === "running", "the run to start");
    expect(slow.seen).toEqual([{ runId: run.id, reason: null }]);
  });

  test("after 30 seconds the run starts anyway, and the hook hears why", async () => {
    const h = harness();
    const slow = slowHook();
    h.runtime.orchestrator.addStartHook(slow.hook);
    const { run } = h.send("hello");
    await h.flush();
    h.clock.advance(START_HOOK_MS - 1);
    await h.flush();
    expect(h.status(run.id)).toBe("starting");
    h.clock.advance(1);
    await h.until(() => h.status(run.id) === "running", "the run to start");
    expect(slow.seen).toEqual([{ runId: run.id, reason: "timeout" }]);
  });

  test("Stop ends the wait at once and the engine never starts", async () => {
    const h = harness();
    const slow = slowHook();
    h.runtime.orchestrator.addStartHook(slow.hook);
    const { run } = h.send("hello");
    await h.flush();
    h.runtime.orchestrator.stopRun(run.id);
    await h.until(() => h.status(run.id) === "cancelled", "the run to stop");
    expect(h.engine.sessions).toHaveLength(0);
    expect(slow.seen).toEqual([{ runId: run.id, reason: "stopped" }]);
  });
});

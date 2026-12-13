import { describe, expect, test } from "bun:test";
import { dayIn, listBoard, titleOf } from "./board";
import { harness } from "./test-harness";

// Master plan 4.16: `runs.list` puts each run in its column.

describe("the team board", () => {
  test("a run with an open card is under Needs you, active under Working, queued under Waiting, ended today under Done", async () => {
    const h = harness();
    const scout = h.newBot("Scout", "mock-b");

    const done = h.send("Write the release notes\nwith the full list");
    await h.until(() => h.status(done.run.id) === "running");
    h.engine.last().end();
    await h.runtime.orchestrator.whenEnded(done.run.id);

    const asking = h.send("Clean the build folder");
    await h.until(() => h.status(asking.run.id) === "running");
    h.engine.last().emit({
      type: "approval_request",
      requestId: "a",
      callId: null,
      toolKind: "shell",
      title: "Run",
      detail: "rm -rf build",
      canAlwaysAllow: true,
    });
    await h.until(() => h.status(asking.run.id) === "waiting_approval");

    const working = h.send("Research the market", { botId: scout.id });
    await h.until(() => h.status(working.run.id) === "running");
    const waiting = h.send("Then summarise", { botId: scout.id });

    const board = listBoard(h.store, { limit: 50, now: h.clock.now(), timeZone: "UTC" });
    const column = (id: string) => board.find((s) => s.run.id === id)?.column;
    expect(column(asking.run.id)).toBe("needs_you");
    expect(column(working.run.id)).toBe("working");
    expect(column(waiting.run.id)).toBe("waiting");
    expect(column(done.run.id)).toBe("done");
    const summary = board.find((s) => s.run.id === done.run.id);
    expect(summary).toMatchObject({ botId: h.bot.id, title: "Write the release notes" });

    // Tomorrow, the run that ended today has left the board. Open work stays.
    const tomorrow = h.clock.now() + 24 * 60 * 60_000;
    const later = listBoard(h.store, { limit: 50, now: tomorrow, timeZone: "UTC" });
    expect(later.some((s) => s.run.id === done.run.id)).toBe(false);
    expect(later.some((s) => s.run.id === asking.run.id)).toBe(true);
    await h.runtime.stop();
  });

  test("a helper's run is listed with its parent and the helper's title", async () => {
    const h = harness();
    const parent = h.send("Use a helper").run;
    await h.until(() => h.status(parent.id) === "running");
    const child = h.runtime.orchestrator.startRun({
      botId: h.bot.id,
      trigger: "helper",
      request: "A long brief\nwith details",
      parentRunId: parent.id,
      helper: {
        connectionId: "mock-b",
        model: null,
        effort: null,
        role: "review",
        title: "Review the diff",
        mayChangeFiles: false,
      },
      session: {
        connectionId: "mock-b",
        model: null,
        effort: null,
        instructions: "You are a helper agent.",
      },
    });
    await h.until(() => h.status(child.id) === "running");
    const board = listBoard(h.store, { limit: 50, now: h.clock.now(), timeZone: "UTC" });
    expect(board.find((s) => s.run.id === child.id)).toMatchObject({
      title: "Review the diff",
      column: "working",
      run: { parentRunId: parent.id },
    });
    await h.runtime.stop();
  });

  test("the day boundary follows the user's time zone", () => {
    const at = Date.parse("2026-11-23T23:30:00Z");
    expect(dayIn(at, "UTC")).toBe("2026-11-23");
    expect(dayIn(at, "Asia/Kathmandu")).toBe("2026-11-24");
    expect(dayIn(at, "Not/AZone")).toBe("2026-11-23");
  });

  test("a long first line is cut", () => {
    const title = titleOf({ request: `${"x".repeat(200)}\nmore`, helper: null } as never);
    expect(title.length).toBe(120);
    expect(title.endsWith("…")).toBe(true);
  });
});

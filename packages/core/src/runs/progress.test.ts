import { describe, expect, test } from "bun:test";
import type { Item } from "@kivobot/contracts";
import { endedProgressState, mergeProgress, PROGRESS_WRITE_MS, progressLine } from "./progress";
import { type Harness, harness } from "./test-harness";

// The progress line (M2, T52b): one item per run, updated in place at most once a second,
// its text the bot's activity, and finished or stopped when the run ends.

type ProgressItem = Extract<Item, { kind: "progress" }>;

const progressItems = (h: Harness): ProgressItem[] =>
  h.chat().filter((i): i is ProgressItem => i.kind === "progress");

async function running(h: Harness, runId: string) {
  await h.until(() => h.status(runId) === "running", "running");
}

describe("the progress fields", () => {
  test("a report keeps the step and total it leaves out, and refuses bad numbers", () => {
    const first = mergeProgress({ text: "  Reading   the file ", step: 1, total: 4 }, null);
    expect(first).toEqual({ text: "Reading the file", step: 1, total: 4 });
    expect(mergeProgress({ text: "Cleaning" }, first)).toEqual({
      text: "Cleaning",
      step: 1,
      total: 4,
    });
    expect(mergeProgress({ text: "Any", step: null, total: null }, first)).toEqual({
      text: "Any",
      step: null,
      total: null,
    });
    expect(() => mergeProgress({ text: " " }, null)).toThrow("empty");
    expect(() => mergeProgress({ text: "x", step: 0 }, null)).toThrow("1 to 50");
    expect(() => mergeProgress({ text: "x", total: 51 }, null)).toThrow("1 to 50");
    expect(() => mergeProgress({ text: "x", step: 5, total: 4 }, null)).toThrow("past the total");
    expect(mergeProgress({ text: "x".repeat(200) }, null).text).toHaveLength(120);
  });

  test("the line in words, and the end state", () => {
    expect(progressLine({ text: "Reading the sales file", step: 2, total: 4 })).toBe(
      "Step 2 of 4 · Reading the sales file",
    );
    expect(progressLine({ text: "Reading", step: 2, total: null })).toBe("Step 2 · Reading");
    expect(progressLine({ text: "Reading", step: null, total: null })).toBe("Reading");
    expect(endedProgressState("completed")).toBe("done");
    expect(endedProgressState("interrupted")).toBe("stopped");
    expect(endedProgressState("failed")).toBe("stopped");
  });
});

describe("a run's progress line", () => {
  test("one item per run, written at most once a second; the last report wins", async () => {
    const h = harness();
    const { run } = h.send("make the report");
    await running(h, run.id);
    const orchestrator = h.runtime.orchestrator;

    expect(
      orchestrator.reportProgress(run.id, { text: "Reading the file", step: 1, total: 4 }),
    ).toEqual({ text: "Reading the file", step: 1, total: 4 });
    expect(progressItems(h)).toHaveLength(1);
    expect(progressItems(h)[0]).toMatchObject({ step: 1, total: 4, state: "active" });

    // Two reports inside the second are merged into one write when it is up.
    orchestrator.reportProgress(run.id, { text: "Cleaning the rows", step: 2 });
    orchestrator.reportProgress(run.id, { text: "Totalling", step: 3 });
    expect(progressItems(h)[0]).toMatchObject({ text: "Reading the file", step: 1 });
    const updatesBefore = h.events.filter(
      (e) => e.type === "item.updated" && e.item.kind === "progress",
    ).length;
    h.clock.advance(PROGRESS_WRITE_MS);
    await h.flush();
    expect(progressItems(h)).toHaveLength(1);
    expect(progressItems(h)[0]).toMatchObject({ text: "Totalling", step: 3, total: 4 });
    const updatesAfter = h.events.filter(
      (e) => e.type === "item.updated" && e.item.kind === "progress",
    ).length;
    expect(updatesAfter - updatesBefore).toBe(1);

    // The bot works on the progress text, even while a tool runs and between tools.
    expect(h.store.bots.get(h.bot.id)?.status).toMatchObject({
      state: "working",
      activity: "Totalling",
    });
    h.engine.last().emit({
      type: "tool_start",
      callId: "t1",
      toolKind: "file_read",
      title: "Read sales.csv",
      input: { path: "sales.csv" },
    });
    await h.flush();
    expect(h.store.bots.get(h.bot.id)?.status.activity).toBe("Totalling");
    h.engine.last().emit({ type: "tool_end", callId: "t1", status: "completed", output: "ok" });
    await h.flush();
    expect(h.store.bots.get(h.bot.id)?.status).toMatchObject({
      state: "working",
      activity: "Totalling",
    });

    h.engine.last().end();
    await orchestrator.whenEnded(run.id);
    expect(progressItems(h)[0]).toMatchObject({ text: "Totalling", step: 3, state: "done" });
    expect(h.store.bots.get(h.bot.id)?.status.activity).toBeNull();
    // A report after the end changes nothing.
    expect(orchestrator.reportProgress(run.id, { text: "Late" })).toBeNull();
    expect(progressItems(h)).toHaveLength(1);
  });

  test("a report that waits is written as the run ends, and a stopped run reads stopped", async () => {
    const h = harness();
    const { run } = h.send("long job");
    await running(h, run.id);
    h.runtime.orchestrator.reportProgress(run.id, { text: "Step one", step: 1, total: 3 });
    h.runtime.orchestrator.reportProgress(run.id, { text: "Step two", step: 2 });
    h.runtime.orchestrator.stopBot(h.bot.id);
    await h.runtime.orchestrator.whenEnded(run.id);
    expect(progressItems(h)).toHaveLength(1);
    expect(progressItems(h)[0]).toMatchObject({ text: "Step two", step: 2, state: "stopped" });
    // No write is left waiting for the timer.
    h.clock.advance(PROGRESS_WRITE_MS * 2);
    await h.flush();
    expect(progressItems(h)[0]).toMatchObject({ text: "Step two", state: "stopped" });
  });

  test("each run gets its own line", async () => {
    const h = harness();
    const first = h.send("one").run;
    await running(h, first.id);
    h.runtime.orchestrator.reportProgress(first.id, { text: "First job" });
    h.engine.last().end();
    await h.runtime.orchestrator.whenEnded(first.id);
    const second = h.send("two").run;
    await running(h, second.id);
    h.runtime.orchestrator.reportProgress(second.id, { text: "Second job" });
    const items = progressItems(h);
    expect(items.map((i) => [i.runId, i.text, i.state])).toEqual([
      [first.id, "First job", "done"],
      [second.id, "Second job", "active"],
    ]);
  });
});

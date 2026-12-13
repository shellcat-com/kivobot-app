import { describe, expect, test } from "bun:test";
import type { ProgressItem } from "@kivobot/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { progressLine } from "./line";
import { ProgressRow } from "./ProgressRow";

const item = (over: Partial<ProgressItem> = {}): ProgressItem => ({
  id: "01PROGRESS",
  kind: "progress",
  botId: "b1",
  runId: "r1",
  sessionId: null,
  createdAt: "2026-11-24T10:00:00.000Z",
  updatedAt: "2026-11-24T10:00:00.000Z",
  fromHelper: false,
  text: "Reading the sales file",
  step: 2,
  total: 4,
  state: "active",
  ...over,
});

describe("progressLine", () => {
  test("active with a count: the step, the text, and how far along", () => {
    expect(progressLine(item())).toEqual({
      text: "Step 2 of 4 · Reading the sales file",
      done: 0.5,
      ended: false,
    });
  });

  test("active without a count: the text alone, no bar", () => {
    expect(progressLine(item({ step: null, total: null }))).toEqual({
      text: "Reading the sales file",
      done: null,
      ended: false,
    });
    expect(progressLine(item({ total: null })).text).toBe("Step 2 · Reading the sales file");
  });

  test("a step past the total is shown as the total", () => {
    expect(progressLine(item({ step: 6 })).text).toBe("Step 4 of 4 · Reading the sales file");
  });

  test("done and stopped are quiet and say where the run ended", () => {
    expect(progressLine(item({ state: "done", step: 4 }))).toEqual({
      text: "Finished 4 of 4 steps",
      done: null,
      ended: true,
    });
    expect(progressLine(item({ state: "done", step: null, total: null })).text).toBe("Finished");
    expect(progressLine(item({ state: "stopped" })).text).toBe("Stopped at step 2 of 4");
    expect(progressLine(item({ state: "stopped", step: null, total: null })).text).toBe("Stopped");
    expect(progressLine(item({ state: "stopped", total: null })).text).toBe("Stopped at step 2");
  });
});

describe("ProgressRow", () => {
  const html = (p: ProgressItem) =>
    renderToStaticMarkup(<ProgressRow item={p} context={{ botId: "b1", bot: null }} />);

  test("active: one line and a thin bar at the right width, with no transition", () => {
    const out = html(item());
    expect(out).toContain("Step 2 of 4 · Reading the sales file");
    expect(out).toContain('role="progressbar"');
    expect(out).toContain("width:50%");
    expect(out).not.toContain("transition");
    expect(out).not.toContain("animate");
  });

  test("done: muted text and no bar", () => {
    const out = html(item({ state: "done", step: 4 }));
    expect(out).toContain("Finished 4 of 4 steps");
    expect(out).toContain("text-muted");
    expect(out).not.toContain('role="progressbar"');
  });
});

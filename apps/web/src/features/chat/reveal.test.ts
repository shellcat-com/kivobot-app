import { describe, expect, test } from "bun:test";
import type { Item, ToolCallItem } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { buildRows } from "./logic/rows";
import {
  answerReveal,
  MOUNT_WAIT_MS,
  pendingReveal,
  revealItem,
  revealRun,
  rowHolds,
  transcriptMounted,
} from "./reveal";

const message: Item = examples.items.bot_message;
const tool: ToolCallItem = examples.items.tool_call;

describe("reveal", () => {
  test("a row holds an item by id, and a run by any of its items", () => {
    const rows = buildRows([{ ...message, id: "m1", runId: "r1" }]);
    const row = rows.find((r) => r.type === "item");
    if (!row) throw new Error("no item row");
    expect(rowHolds(row, { kind: "item", id: "m1" })).toBe(true);
    expect(rowHolds(row, { kind: "run", id: "r1" })).toBe(true);
    expect(rowHolds(row, { kind: "item", id: "other" })).toBe(false);
    const activity = { type: "activity" as const, key: "a", tools: [{ ...tool, id: "t1" }] };
    expect(rowHolds(activity, { kind: "item", id: "t1" })).toBe(true);
    expect(rowHolds({ type: "older" }, { kind: "item", id: "m1" })).toBe(false);
  });

  test("the transcript's answer settles the promise; a newer request replaces an older one", async () => {
    const first = revealItem("kivo", "m1");
    const firstSeq = pendingReveal()?.seq ?? -1;
    const second = revealRun("kivo", "r1", { focus: false });
    expect(await first).toBe(false);
    const request = pendingReveal();
    expect(request?.target).toEqual({ kind: "run", id: "r1" });
    expect(request?.focus).toBe(false);
    expect(request?.seq).toBeGreaterThan(firstSeq);
    answerReveal(request?.seq ?? -1, true);
    expect(await second).toBe(true);
    expect(pendingReveal()).toBeNull();
  });

  test("a request for a chat that is not open is not found at once", async () => {
    const started = Date.now();
    expect(await revealItem("closed", "m1")).toBe(false);
    expect(Date.now() - started).toBeLessThan(MOUNT_WAIT_MS + 1000);
    expect(pendingReveal()).toBeNull();
  });

  test("a request for an open chat waits for the transcript's answer", async () => {
    const leave = transcriptMounted("open");
    const asked = revealItem("open", "m1");
    await new Promise((done) => setTimeout(done, MOUNT_WAIT_MS + 50));
    const request = pendingReveal();
    expect(request?.botId).toBe("open");
    answerReveal(request?.seq ?? -1, true);
    expect(await asked).toBe(true);
    leave();
  });
});

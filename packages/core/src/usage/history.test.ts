import { describe, expect, test } from "bun:test";
import type { RunRecord } from "../ports";
import { dayBefore, historySince, usageHistory } from "./history";

function run(
  botId: string,
  connectionId: string | null,
  startedAt: string | null,
  usage: RunRecord["usage"] = null,
): RunRecord {
  return { botId, connectionId, startedAt, usage } as RunRecord;
}

const now = Date.parse("2026-11-23T15:00:00.000Z");

describe("usage history", () => {
  test("counts each started run on its day, per bot and per provider", () => {
    const history = usageHistory(
      [
        run("kivo", "claude", "2026-11-23T09:00:00.000Z", { inputTokens: 100, outputTokens: 20 }),
        run("kivo", "claude", "2026-11-22T09:00:00.000Z", { inputTokens: 50, costUsd: 0.1 }),
        run("scout", "codex", "2026-11-23T10:00:00.000Z", { outputTokens: 5 }),
        // Queued and never started: not counted.
        run("scout", "codex", null),
        // Older than the range: not counted.
        run("scout", "codex", "2026-10-01T10:00:00.000Z", { inputTokens: 999 }),
      ],
      { now, timeZone: "UTC", days: 30 },
    );
    expect(history.from).toBe("2026-10-25");
    expect(history.to).toBe("2026-11-23");
    expect(history.days).toHaveLength(30);
    expect(history.days[0]?.day).toBe("2026-10-25");
    expect(history.days.at(-1)).toEqual({
      day: "2026-11-23",
      totals: { runs: 2, inputTokens: 100, outputTokens: 25, costUsd: null, costRuns: 0 },
    });
    expect(history.days.at(-2)?.totals).toEqual({
      runs: 1,
      inputTokens: 50,
      outputTokens: 0,
      costUsd: 0.1,
      costRuns: 1,
    });
    expect(history.bots.map((b) => [b.botId, b.totals.runs])).toEqual([
      ["kivo", 2],
      ["scout", 1],
    ]);
    expect(history.connections.map((c) => c.connectionId)).toEqual(["claude", "codex"]);
    expect(history.total).toEqual({
      runs: 3,
      inputTokens: 150,
      outputTokens: 25,
      costUsd: 0.1,
      costRuns: 1,
    });
  });

  test("days follow the user's time zone", () => {
    // 03:00 UTC on the 23rd is still the 22nd in Chicago.
    const history = usageHistory([run("kivo", "claude", "2026-11-23T03:00:00.000Z")], {
      now,
      timeZone: "America/Chicago",
      days: 2,
    });
    expect(history.days.map((d) => [d.day, d.totals.runs])).toEqual([
      ["2026-11-22", 1],
      ["2026-11-23", 0],
    ]);
  });

  test("an empty history still lists every day", () => {
    const history = usageHistory([], { now, timeZone: "UTC", days: 7 });
    expect(history.days).toHaveLength(7);
    expect(history.bots).toEqual([]);
    expect(history.total.runs).toBe(0);
  });

  test("day arithmetic crosses months and years", () => {
    expect(dayBefore("2026-03-01", 1)).toBe("2026-02-28");
    expect(dayBefore("2027-01-01", 1)).toBe("2026-12-31");
    expect(Date.parse(historySince(now, 30))).toBe(now - 38 * 24 * 60 * 60 * 1000);
  });
});

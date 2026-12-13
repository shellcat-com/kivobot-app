import { beforeEach, describe, expect, test } from "bun:test";
import type { RunSummary } from "@kivobot/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { buildBoard, columnFor, firstLine, holdColumn, splitPeerNote, ulidTime } from "./model";
import { nextPos, tabStopRun } from "./nav";
import { PausedMark } from "./PauseAllSwitch";
import { TeamBoardView, type TeamBoardViewProps } from "./TeamBoard";
import {
  approval,
  boardInput,
  bots,
  fullList,
  kivo,
  makeRun,
  manyDone,
  NOW,
  runs,
  scout,
  seed,
  settings,
  summary,
  ulid,
} from "./testing/fixtures";
import { stopAllStep, useBoardUi } from "./ui";

const html = (node: React.ReactNode) => renderToStaticMarkup(node);

function view(patch: Partial<TeamBoardViewProps> = {}, input = boardInput()) {
  return html(
    <TeamBoardView
      model={buildBoard(input)}
      status="ready"
      error={null}
      offline={false}
      onRetry={() => {}}
      onClose={() => {}}
      onOpenBot={() => {}}
      layout="columns"
      skeletonDelayMs={0}
      {...patch}
    />,
  );
}

/** The markup of one column: from its section to the next one. */
function column(out: string, name: string): string {
  const start = out.indexOf(`data-testid="board-column-${name}"`);
  expect(start).toBeGreaterThan(-1);
  const rest = out.slice(start + 10);
  const next = rest.search(/data-testid="board-column-(needs_you|working|waiting|done)"/);
  return out.slice(start, next === -1 ? undefined : start + 10 + next);
}

const cardCount = (markup: string) => markup.split('data-testid="run-card"').length - 1;

describe("buildBoard", () => {
  test("puts each run in its column, with counts", () => {
    const model = buildBoard(boardInput());
    const ids = (c: keyof typeof model.columns) => model.columns[c].map((x) => x.run.id);
    expect(ids("needs_you")).toEqual([runs.writerQuestion.id, runs.scoutApproval.id]);
    expect(ids("working")).toEqual([runs.kivoWorking.id]);
    expect(ids("waiting")).toEqual([runs.kivoQueued.id, runs.writerRoutine.id]);
    expect(ids("done")).toEqual([runs.writerFailed.id, runs.scoutDone.id]);
    // The helper sits under its parent and counts in the parent's column.
    expect(model.columns.working[0]?.helpers.map((h) => h.run.id)).toEqual([runs.kivoHelper.id]);
    expect(model.counts).toEqual({ needs_you: 2, working: 2, waiting: 2, done: 2 });
    expect(model.activeCount).toBe(4);
    expect(model.empty).toBe(false);
  });

  test("a held Done column keeps its cards in place; a new card waits", () => {
    const model = buildBoard(boardInput());
    const done = model.columns.done;
    const shown = done.map((c) => c.run.id);
    const [first, second] = done;
    if (!first || !second) throw new Error("two done cards expected");
    const fresh = { ...first, run: { ...first.run, id: "RUNFRESH" } };
    // Live, the new card is on top and the others move down one place.
    const held = holdColumn(shown, [fresh, second, first]);
    expect(held.map((c) => c.run.id)).toEqual(shown);
    // A card that left the column leaves.
    expect(holdColumn(shown, [second]).map((c) => c.run.id)).toEqual([second.run.id]);
  });

  test("names what started each run", () => {
    const model = buildBoard(boardInput());
    const card = (id: string) =>
      [...Object.values(model.columns).flat(), ...(model.columns.working[0]?.helpers ?? [])].find(
        (c) => c.run.id === id,
      );
    expect(card(runs.kivoWorking.id)?.source).toEqual({ kind: "user" });
    expect(card(runs.writerRoutine.id)?.source).toEqual({
      kind: "routine",
      name: "Morning digest",
    });
    expect(card(runs.scoutDone.id)?.source).toEqual({ kind: "peer", name: "Kivo" });
    expect(card(runs.kivoHelper.id)?.source).toEqual({
      kind: "helper",
      parentName: "Kivo",
      model: "gpt-6.2-sol",
    });
  });

  test("a run that ended yesterday is not on the board", () => {
    const model = buildBoard(boardInput({ summaries: [summary(runs.yesterday, "done", "Old")] }));
    expect(model.empty).toBe(true);
  });

  test("a store event newer than the list moves the card: answered approval to Working", () => {
    const answered = { ...approval, status: "allowed" as const };
    const running = { ...runs.scoutApproval, status: "running" as const };
    const model = buildBoard(
      boardInput({
        approvals: { [answered.id]: answered },
        runs: { [running.id]: running },
        baseline: {},
      }),
    );
    expect(model.columns.needs_you.map((c) => c.run.id)).toEqual([runs.writerQuestion.id]);
    expect(model.columns.working.map((c) => c.run.id)).toContain(runs.scoutApproval.id);
  });

  test("a run the store held before the list arrived does not override the list", () => {
    const stale = { ...runs.kivoWorking, status: "queued" as const };
    const model = buildBoard(
      boardInput({ runs: { [stale.id]: stale }, baseline: { [stale.id]: stale } }),
    );
    expect(model.columns.working.map((c) => c.run.id)).toEqual([runs.kivoWorking.id]);
  });

  test("a run that starts after the board opened appears, titled from its message", () => {
    const fresh = makeRun("RUNNEW", scout.id, { triggerRef: "ITEMNEW", status: "queued" });
    const model = buildBoard(
      boardInput({
        runs: { [fresh.id]: fresh },
        items: {
          ITEMNEW: {
            id: "ITEMNEW",
            botId: scout.id,
            runId: fresh.id,
            sessionId: null,
            createdAt: new Date(NOW).toISOString(),
            updatedAt: new Date(NOW).toISOString(),
            fromHelper: false,
            kind: "user_message",
            text: "\n  Look up the weather\nand more",
            queued: true,
          },
        },
      }),
    );
    const card = model.columns.waiting.find((c) => c.run.id === "RUNNEW");
    expect(card?.title).toBe("Look up the weather");
  });

  test("Stop all moves every Working card to Done today as stopped", () => {
    const now = new Date(NOW).toISOString();
    const stopped = Object.fromEntries(
      [runs.kivoWorking, runs.kivoHelper].map((r) => [
        r.id,
        { ...r, status: "cancelled" as const, endedAt: now },
      ]),
    );
    const model = buildBoard(boardInput({ runs: stopped }));
    expect(model.columns.working).toEqual([]);
    const done = model.columns.done.find((c) => c.run.id === runs.kivoWorking.id);
    expect(done?.run.status).toBe("cancelled");
  });

  test("a helper that needs the user is its own card under Needs you", () => {
    const helperRun = { ...runs.kivoHelper, status: "waiting_approval" as const };
    const helperCard = {
      ...approval,
      id: ulid(NOW, "HELPERAPPR"),
      botId: kivo.id,
      runId: helperRun.id,
    };
    const model = buildBoard(
      boardInput({
        runs: { [helperRun.id]: helperRun },
        approvals: { [approval.id]: approval, [helperCard.id]: helperCard },
      }),
    );
    expect(model.columns.needs_you.map((c) => c.run.id)).toContain(helperRun.id);
    expect(model.columns.working[0]?.helpers).toEqual([]);
  });

  test("a working helper under a Needs you parent is its own card under Working", () => {
    const parent = { ...runs.kivoWorking, status: "waiting_approval" as const };
    const parentCard = {
      ...approval,
      id: ulid(NOW, "PARENTAPPR"),
      botId: kivo.id,
      runId: parent.id,
    };
    const model = buildBoard(
      boardInput({
        runs: { [parent.id]: parent },
        approvals: { [approval.id]: approval, [parentCard.id]: parentCard },
      }),
    );
    const needsYou = model.columns.needs_you.find((c) => c.run.id === parent.id);
    expect(needsYou?.helpers).toEqual([]);
    const helper = model.columns.working.find((c) => c.run.id === runs.kivoHelper.id);
    expect(helper?.source).toEqual({ kind: "helper", parentName: "Kivo", model: "gpt-6.2-sol" });
    // Each is counted where it is shown.
    expect(model.counts).toEqual({ needs_you: 3, working: 1, waiting: 2, done: 2 });
    const out = column(
      view(
        {},
        boardInput({
          runs: { [parent.id]: parent },
          approvals: { [approval.id]: approval, [parentCard.id]: parentCard },
        }),
      ),
      "needs_you",
    );
    expect(out).not.toContain('data-testid="run-card-stop"');
    expect(out).not.toContain('data-helper="true"');
  });

  test("a helper and its parent that both need the user stay together under Needs you", () => {
    const parent = { ...runs.kivoWorking, status: "waiting_approval" as const };
    const helperRun = { ...runs.kivoHelper, status: "waiting_approval" as const };
    const cards = [parent, helperRun].map((r, i) => ({
      ...approval,
      id: ulid(NOW, `BOTHAPPR${i}`),
      botId: kivo.id,
      runId: r.id,
    }));
    const model = buildBoard(
      boardInput({
        runs: { [parent.id]: parent, [helperRun.id]: helperRun },
        approvals: Object.fromEntries([approval, ...cards].map((c) => [c.id, c])),
      }),
    );
    const card = model.columns.needs_you.find((c) => c.run.id === parent.id);
    expect(card?.helpers.map((h) => h.run.id)).toEqual([helperRun.id]);
    expect(model.columns.working).toEqual([]);
  });

  test("a deleted bot's runs leave the board", () => {
    const { [scout.id]: _gone, ...rest } = bots;
    const model = buildBoard(boardInput({ bots: rest }));
    expect(
      Object.values(model.columns)
        .flat()
        .some((c) => c.bot.id === scout.id),
    ).toBe(false);
  });

  test("before the list arrives the board is empty and loading", () => {
    expect(buildBoard(boardInput({ summaries: null })).empty).toBe(true);
  });
});

describe("helpers", () => {
  test("columnFor matches the daemon's rules", () => {
    const today = "2026-11-23";
    expect(columnFor(runs.kivoWorking, true, today, "UTC")).toBe("needs_you");
    expect(columnFor(runs.kivoWorking, false, today, "UTC")).toBe("working");
    expect(columnFor(runs.kivoQueued, false, today, "UTC")).toBe("waiting");
    expect(columnFor(runs.scoutDone, false, today, "UTC")).toBe("done");
    expect(columnFor(runs.yesterday, false, today, "UTC")).toBeNull();
  });

  test("firstLine, splitPeerNote, ulidTime", () => {
    expect(firstLine("\n\n  one\ntwo")).toBe("one");
    expect(firstLine("x".repeat(200))).toHaveLength(120);
    const scoutTwo = { ...scout, id: "B2", name: "Scout Two" };
    expect(splitPeerNote("Scout Two asked: hi", [scout, scoutTwo])).toEqual({
      name: "Scout Two",
      text: "hi",
    });
    expect(splitPeerNote("Someone asked: hi", [scout])).toBeNull();
    expect(ulidTime(ulid(NOW, "X"))).toBe(NOW);
    expect(ulidTime("short")).toBeNull();
  });

  test("arrow keys move between cards and columns", () => {
    const order = ["needs_you", "working", "waiting", "done"] as const;
    const sizes = { needs_you: 2, working: 0, waiting: 3, done: 1 };
    const at = (column: (typeof order)[number], index: number) => ({ column, index });
    expect(nextPos(at("needs_you", 0), "ArrowDown", order, sizes)).toEqual(at("needs_you", 1));
    expect(nextPos(at("needs_you", 1), "ArrowDown", order, sizes)).toBeNull();
    expect(nextPos(at("needs_you", 1), "ArrowUp", order, sizes)).toEqual(at("needs_you", 0));
    // Right skips the empty Working column and keeps the row.
    expect(nextPos(at("needs_you", 1), "ArrowRight", order, sizes)).toEqual(at("waiting", 1));
    // Into a shorter column: the last card.
    expect(nextPos(at("waiting", 2), "ArrowRight", order, sizes)).toEqual(at("done", 0));
    expect(nextPos(at("done", 0), "ArrowRight", order, sizes)).toBeNull();
    expect(nextPos(at("waiting", 2), "ArrowLeft", order, sizes)).toEqual(at("needs_you", 1));
    expect(nextPos(at("waiting", 1), "Home", order, sizes)).toEqual(at("waiting", 0));
    expect(nextPos(at("waiting", 0), "End", order, sizes)).toEqual(at("waiting", 2));
  });
});

describe("Stop all request", () => {
  const step = (patch: Partial<Parameters<typeof stopAllStep>[0]>) =>
    stopAllStep({ requested: true, status: "ready", offline: false, count: 2, ...patch });

  test("a request from the palette waits for the list, then asks", () => {
    // Before the list arrives the count is 0. That is not "Nothing is running".
    expect(step({ status: "loading", count: 0 })).toBe("wait");
    expect(step({ status: "ready", count: 2 })).toBe("confirm");
    expect(step({ status: "ready", count: 0 })).toBe("none");
  });

  test("a request that cannot go on is dropped", () => {
    expect(step({ offline: true })).toBe("drop");
    expect(step({ status: "loading", offline: true, count: 0 })).toBe("drop");
    expect(step({ status: "error", count: 0 })).toBe("drop");
    expect(step({ requested: false })).toBe("idle");
  });

  test("the confirm is in the page only for a request the board can act on", () => {
    useBoardUi.getState().setStopAll(true);
    try {
      seed();
      expect(view({ status: "loading" }, boardInput({ summaries: null }))).not.toContain(
        'data-testid="stop-all-confirm"',
      );
      expect(view({ offline: true })).not.toContain('data-testid="stop-all-confirm"');
    } finally {
      useBoardUi.getState().setStopAll(false);
    }
  });
});

describe("the tab stop", () => {
  const ids = { needs_you: ["a", "b"], working: ["c"], waiting: [], done: ["d"] };
  const all = ["needs_you", "working", "waiting", "done"] as const;

  test("follows the focused run, not its place", () => {
    expect(tabStopRun(ids, all, null)).toBe("a");
    expect(tabStopRun(ids, all, "c")).toBe("c");
    // The run moved to another column: it is still the tab stop.
    const moved = { ...ids, working: [], done: ["c", "d"] };
    expect(tabStopRun(moved, all, "c")).toBe("c");
  });

  test("falls back to the first card when the run is gone or off screen", () => {
    expect(tabStopRun(ids, all, "gone")).toBe("a");
    expect(tabStopRun(ids, ["working"], "a")).toBe("c");
    expect(tabStopRun(ids, ["waiting"], "a")).toBeNull();
  });
});

describe("TeamBoardView", () => {
  beforeEach(() => seed());

  test("Needs you: the open approval and question, answerable on the board", () => {
    const out = column(view(), "needs_you");
    expect(cardCount(out)).toBe(2);
    expect(out).toContain('data-testid="pinned-approval-card"');
    expect(out).toContain("rm -rf build");
    for (const label of ["Allow once", "Always allow", "Deny"]) expect(out).toContain(`>${label}<`);
    expect(out).toContain('data-testid="pinned-question-card"');
    expect(out).toContain("Which tone should the post use?");
    expect(out).toMatch(/Waiting for you \d/);
    expect(out).toContain("border-warning");
    expect(out).not.toContain('data-testid="run-card-stop"');
  });

  test("Working: the card has Stop, and the helper sits under it with the bot and model", () => {
    const out = column(view(), "working");
    expect(cardCount(out)).toBe(2);
    expect(out).toContain("Fix the failing parser tests");
    expect(out).toContain("From you");
    expect(out).toMatch(/Running \d/);
    expect(out).toContain('aria-label="Stop Kivo"');
    expect(out).toContain('aria-label="Helpers of this run"');
    expect(out).toContain('data-helper="true"');
    expect(out).toContain("Helper of Kivo · gpt-6.2-sol");
    expect(out).toContain("Check the parser");
    expect(out).toContain('data-count="2"');
  });

  test("Waiting: queued cards in queue order, with the routine's name", () => {
    const out = column(view(), "waiting");
    expect(cardCount(out)).toBe(2);
    expect(out.indexOf("Then update the changelog")).toBeLessThan(
      out.indexOf("Write the morning digest"),
    );
    expect(out).toContain("Routine: Morning digest");
    expect(out).toMatch(/Queued \d/);
    expect(out).not.toContain("Starts when Pause all is off");
  });

  test("Done today: finished and failed runs, the reason in one line", () => {
    const out = column(view(), "done");
    expect(cardCount(out)).toBe(2);
    expect(out).toContain("Finished 2:20 PM");
    expect(out).toContain("Asked by Kivo");
    expect(out).toContain("Failed 2:35 PM");
    expect(out).toContain('data-testid="run-card-reason"');
    expect(out).toContain("The engine stopped with exit code 1. See the log.");
  });

  test("each column is a labelled region with its count", () => {
    const out = view();
    for (const [name, label] of [
      ["needs_you", "Needs you"],
      ["working", "Working"],
      ["waiting", "Waiting"],
      ["done", "Done today"],
    ]) {
      expect(out).toMatch(
        new RegExp(`<section aria-labelledby="([^"]+)" data-testid="board-column-${name}"`),
      );
      expect(column(out, name as string)).toContain(`<span>${label}</span>`);
    }
    expect(out).toContain('aria-live="assertive"');
  });

  test("the header: Pause all, Stop all, and the cap", () => {
    const out = view();
    expect(out).toContain(">Pause all<");
    expect(out).toContain('data-testid="stop-all"');
    expect(out).toContain(">2 runs at once<");
    expect(out).not.toContain('data-testid="paused-banner"');
  });

  test("one card takes Tab: the first one, and it opens the bot's chat", () => {
    const out = view();
    expect(out.match(/data-card-open=""[^>]*tabindex="0"/g)?.length).toBe(1);
    expect(out).toMatch(
      /data-card-open=""[^>]*data-col="needs_you"[^>]*data-idx="0"[^>]*tabindex="0"/,
    );
    expect(out).toContain('aria-label="Open Writer&#x27;s chat"');
  });

  test("sizes and hover come from tokens", () => {
    const out = view();
    expect(out).not.toContain("var(--surface-3)_60%");
    expect(out).toContain("hover:bg-surface-3");
  });

  test("paused: a banner on the board, and queued cards say why they wait", () => {
    seed({ settings: { ...settings, paused: true } });
    const out = view();
    expect(out).toContain('data-testid="paused-banner"');
    expect(out).toContain("Pause all is on. No new run starts.");
    expect(out).toContain('data-paused="true"');
    expect(column(out, "waiting")).toContain("Starts when Pause all is off");
    expect(html(<PausedMark />)).toContain(">Paused<");
  });

  test("the roster mark shows only while paused", () => {
    expect(html(<PausedMark />)).toBe("");
  });

  test("empty: one line and one action", () => {
    const out = view({}, boardInput({ summaries: [] }));
    expect(out).toContain('data-testid="board-empty"');
    expect(out).toContain("Nothing running. Your bots are idle");
    expect(out).not.toContain('data-testid="board-column-');
  });

  test("loading: skeleton columns with words for screen readers", () => {
    const out = view({ status: "loading" }, boardInput({ summaries: null }));
    expect(out).toContain('data-testid="board-loading"');
    expect(out).toContain("Loading the team board");
    expect(out).toContain("kv-skeleton");
  });

  test("error: the reason and Retry", () => {
    const out = view({ status: "error", error: "Socket closed." }, boardInput({ summaries: null }));
    expect(out).toContain("Could not load the team board: Socket closed.");
    expect(out).toContain(">Retry<");
  });

  test("offline: read only, with the last known state", () => {
    const out = view({ offline: true });
    expect(cardCount(out)).toBe(8);
    expect(column(out, "needs_you")).toContain("<fieldset disabled=");
    expect(out).toMatch(
      /data-testid="stop-all"[^>]*aria-disabled="true"|aria-disabled="true"[^>]*data-testid="stop-all"/,
    );
  });

  test("tabs on a narrow board: one column at a time, the tabs carry the counts", () => {
    const out = view({ layout: "tabs" });
    expect(out).toContain('data-testid="board-tabs"');
    expect(out).toContain('role="tablist"');
    expect(out.match(/role="tab"/g)?.length).toBe(4);
    expect(out).toContain('data-testid="board-column-needs_you"');
    expect(out).not.toContain('data-testid="board-column-done"');
  });

  test("200 finished runs today all render in the scrolling Done today column", () => {
    const list: RunSummary[] = [...fullList, ...manyDone(200)];
    const out = column(view({}, boardInput({ summaries: list })), "done");
    expect(cardCount(out)).toBe(202);
    expect(out).toContain("overflow-y-auto");
    // Cards off screen skip layout and paint until they scroll in.
    expect(out).toContain("[content-visibility:auto]");
  });
});

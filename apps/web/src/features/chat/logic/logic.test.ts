import { describe, expect, test } from "bun:test";
import type { Item, ToolCallItem } from "@kivobot/contracts";
import { alwaysAllowReach } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { effortFor, pickerModels } from "../composer/models";
import { loadOnce } from "../markdown/highlight";
import { canAnchor, type DrawnRow, pickAnchor, restoreTop } from "./anchor";
import { appCardName } from "./appCard";
import { CARD_GUARD_MS, ignoresClick, NO_CARD, nextGuard } from "./cardGuard";
import { parseCommand } from "./commands";
import { coverageFor } from "./coverage";
import { parseDiff } from "./diff";
import { isAtEnd, onGrow } from "./follow";
import { dayKey, dayLabel, whenLabel } from "./format";
import { anchorIndex, buildRows, summarizeActivity } from "./rows";
import { isSaveCard } from "./saveCard";

const base = examples.items;
const at = (iso: string) => ({ createdAt: iso, updatedAt: iso });
function tool(
  id: string,
  toolKind: ToolCallItem["toolKind"],
  status: ToolCallItem["status"] = "completed",
): ToolCallItem {
  return { ...base.tool_call, id, toolKind, status, ...at("2026-11-23T10:00:00.000Z") };
}

describe("buildRows", () => {
  test("adds a date separator before the first item and at each new day", () => {
    const items: Item[] = [
      { ...base.user_message, id: "a", ...at("2026-11-22T10:00:00") },
      { ...base.bot_message, id: "b", ...at("2026-11-22T10:01:00") },
      { ...base.user_message, id: "c", ...at("2026-11-23T10:00:00") },
    ];
    expect(buildRows(items).map((r) => r.type)).toEqual(["day", "item", "item", "day", "item"]);
  });

  test("collapses consecutive tool calls into one activity row", () => {
    const items: Item[] = [
      { ...base.bot_message, id: "m", ...at("2026-11-23T10:00:00") },
      tool("t1", "shell"),
      tool("t2", "file_edit"),
      tool("t3", "shell"),
      { ...base.bot_message, id: "m2", ...at("2026-11-23T10:00:00") },
      tool("t4", "search"),
    ];
    const rows = buildRows(items);
    const groups = rows.filter((r) => r.type === "activity");
    expect(groups).toHaveLength(2);
    expect(groups[0]?.type === "activity" && groups[0].tools.map((t) => t.id)).toEqual([
      "t1",
      "t2",
      "t3",
    ]);
  });

  test("queued messages go under the active reply, at the end", () => {
    const items: Item[] = [
      { ...base.user_message, id: "q", queued: true, ...at("2026-11-23T10:00:01") },
      { ...base.bot_message, id: "b", streaming: true, ...at("2026-11-23T10:00:02") },
    ];
    const rows = buildRows(items);
    expect(rows.map((r) => r.type)).toEqual(["day", "item", "queued"]);
    expect(anchorIndex(rows)).toBe(1);
  });
});

describe("summarizeActivity", () => {
  test("counts kinds in order and notes failures and the running tool", () => {
    const s = summarizeActivity([
      tool("1", "shell"),
      tool("2", "file_edit", "failed"),
      tool("3", "shell", "running"),
    ]);
    expect(s.parts).toEqual([
      { kind: "shell", count: 2 },
      { kind: "file_edit", count: 1 },
    ]);
    expect(s.failed).toBe(1);
    expect(s.running?.id).toBe("3");
  });
});

describe("onGrow", () => {
  const view = { scrollTop: 0, clientHeight: 500, topGap: 16, releasedKey: null };
  test("follows to the end while the reply fits", () => {
    expect(
      onGrow({ ...view, following: true, scrollHeight: 900, anchorStart: 600, anchorKey: "r" }),
    ).toEqual({
      scrollTo: 400,
      following: true,
    });
  });
  test("keeps the start of a reply that grew past the view, and stops following", () => {
    const r = onGrow({
      ...view,
      scrollTop: 300,
      following: true,
      scrollHeight: 1400,
      anchorStart: 316,
      anchorKey: "r",
    });
    expect(r).toEqual({ scrollTo: 300, following: false });
  });
  test("never moves a reader who is not following", () => {
    expect(
      onGrow({ ...view, following: false, scrollHeight: 2000, anchorStart: 0, anchorKey: "r" })
        .scrollTo,
    ).toBeNull();
  });
  test("after Jump to latest, the same reply is followed to the end", () => {
    const r = onGrow({
      ...view,
      following: true,
      scrollHeight: 1400,
      anchorStart: 100,
      anchorKey: "r",
      releasedKey: "r",
    });
    expect(r).toEqual({ scrollTo: 900, following: true });
  });
  test("isAtEnd allows a little slack", () => {
    expect(isAtEnd(480, 500, 1000)).toBe(true);
    expect(isAtEnd(400, 500, 1000)).toBe(false);
  });
});

describe("coverageFor", () => {
  test("a shell command covers itself with more arguments", () => {
    expect(coverageFor({ toolKind: "shell", detail: " git status " })).toEqual({
      reach: "command_with_arguments",
      words: "command",
      detail: "git status",
    });
  });
  test("a command that runs another command covers only itself", () => {
    expect(coverageFor({ toolKind: "shell", detail: "env FOO=1 make" })?.words).toBe(
      "exactCommand",
    );
    expect(coverageFor({ toolKind: "shell", detail: "bash build.sh" })?.reach).toBe("exact");
  });
  test("a full path covers what is inside it, a relative path only itself", () => {
    expect(coverageFor({ toolKind: "file_edit", detail: "/work/src" })?.words).toBe("path");
    expect(coverageFor({ toolKind: "file_edit", detail: "src/app.ts" })?.words).toBe("exactPath");
  });
  test("other kinds cover what starts with the detail", () => {
    expect(coverageFor({ toolKind: "mcp", detail: "notion.search" })?.words).toBe("prefix");
  });
  test("a card without detail saves no rule", () => {
    expect(coverageFor({ toolKind: "mcp", detail: " " })).toBeNull();
  });
  test("it agrees with the shared rule for every kind", () => {
    for (const toolKind of ["shell", "file_read", "file_write", "mcp", "web_fetch"] as const) {
      for (const detail of ["ls -la", "/tmp/x", "sudo rm", ""]) {
        expect(coverageFor({ toolKind, detail })?.reach ?? null).toBe(
          alwaysAllowReach(toolKind, detail),
        );
      }
    }
  });
});

describe("scroll anchor", () => {
  const HEIGHT = 40;
  type R = { type: string; key: string };
  // Every row 40 px high, the way the virtualizer would lay them out.
  const draw = (rows: R[]): DrawnRow[] =>
    rows.map((r, index) => ({
      key: r.key,
      index,
      start: index * HEIGHT,
      end: (index + 1) * HEIGHT,
    }));
  const item = (key: string): R => ({ type: "item", key });

  test("older items loaded at scrollTop 0 leave the first message where it was", () => {
    const before: R[] = [
      { type: "older", key: "older" },
      { type: "day", key: "day:2026-11-23" },
      item("m1"),
      item("m2"),
    ];
    const anchor = pickAnchor(draw(before), (i) => before[i]?.type, 0);
    // Not the "older" row or the day row, which are the first two on screen.
    expect(anchor).toEqual({ key: "m1", index: 2, delta: 80 });
    if (!anchor) return;

    // The older page: the "older" row goes, a new day row and three messages come in above.
    const after: R[] = [
      { type: "day", key: "day:2026-11-22" },
      item("o1"),
      item("o2"),
      item("o3"),
      { type: "day", key: "day:2026-11-23" },
      item("m1"),
      item("m2"),
    ];
    const index = after.findIndex((r) => r.key === anchor.key);
    const start = draw(after)[index]?.start ?? 0;
    const top = restoreTop(anchor, index, start);
    expect(top).toBe(120);
    // m1 is as far below the top of the view as before.
    expect(start - (top ?? 0)).toBe(anchor.delta);
  });

  test("an activity row can be the anchor, and a row cut by the top edge counts", () => {
    const rows: R[] = [item("a"), { type: "activity", key: "activity:t1" }, item("b")];
    expect(pickAnchor(draw(rows), (i) => rows[i]?.type, 50)).toEqual({
      key: "activity:t1",
      index: 1,
      delta: -10,
    });
  });

  test("no message on screen: no anchor. A row that kept its place: no scroll", () => {
    const rows: R[] = [
      { type: "older", key: "older" },
      { type: "day", key: "d" },
    ];
    expect(pickAnchor(draw(rows), (i) => rows[i]?.type, 0)).toBeNull();
    expect(canAnchor("queued")).toBe(false);
    expect(restoreTop({ key: "m", index: 2, delta: 8 }, 2, 500)).toBeNull();
    expect(restoreTop({ key: "m", index: 2, delta: 8 }, -1, 0)).toBeNull();
  });
});

describe("pinned card click guard", () => {
  test("a card that replaces another ignores pointer clicks for 400 ms", () => {
    const a = nextGuard(NO_CARD, "A", 1000);
    // The first card of all is not guarded.
    expect(ignoresClick(a, 1, 1001)).toBe(false);
    const b = nextGuard(a, "B", 2000);
    expect(ignoresClick(b, 2, 2100)).toBe(true);
    expect(ignoresClick(b, 1, 2000 + CARD_GUARD_MS - 1)).toBe(true);
    expect(ignoresClick(b, 1, 2000 + CARD_GUARD_MS)).toBe(false);
  });
  test("the keyboard works at once", () => {
    const b = nextGuard(nextGuard(NO_CARD, "A", 0), "B", 100);
    expect(ignoresClick(b, 0, 101)).toBe(false);
  });
  test("a render that shows the same card does not restart the guard", () => {
    const b = nextGuard(nextGuard(NO_CARD, "A", 0), "B", 100);
    expect(nextGuard(b, "B", 450)).toBe(b);
  });
  test("a card that arrives just after the last one left is guarded too", () => {
    const gone = nextGuard(nextGuard(NO_CARD, "A", 0), null, 1000);
    expect(ignoresClick(nextGuard(gone, "B", 1100), 1, 1200)).toBe(true);
    expect(ignoresClick(nextGuard(gone, "B", 5000), 1, 5001)).toBe(false);
  });
});

describe("loadOnce", () => {
  test("a failed load is forgotten, so the next call tries again", async () => {
    const cache = new Map<string, Promise<void>>();
    let calls = 0;
    const load = () => {
      calls++;
      return calls === 1 ? Promise.reject(new Error("offline")) : Promise.resolve();
    };
    await expect(loadOnce(cache, "rust", load)).rejects.toThrow("offline");
    expect(cache.has("rust")).toBe(false);
    await loadOnce(cache, "rust", load);
    await loadOnce(cache, "rust", load);
    expect(calls).toBe(2);
  });
});

describe("parseCommand", () => {
  test("knows /new and /stop and nothing else", () => {
    expect(parseCommand(" /new ")).toBe("new");
    expect(parseCommand("/STOP")).toBe("stop");
    expect(parseCommand("/mock tools")).toBeNull();
    expect(parseCommand("/new idea")).toBeNull();
  });
});

describe("parseDiff", () => {
  test("reads the file, the counts, and line numbers", () => {
    const d = parseDiff(
      [
        "--- a/src/app.ts",
        "+++ b/src/app.ts",
        "@@ -1,3 +1,2 @@",
        " keep",
        "-old",
        "+new",
        " end",
      ].join("\n"),
    );
    expect(d.file).toBe("src/app.ts");
    expect(d.added).toBe(1);
    expect(d.removed).toBe(1);
    expect(d.lines.map((l) => l.kind)).toEqual(["hunk", "context", "remove", "add", "context"]);
    expect(d.lines[3]?.newNo).toBe(2);
  });
});

describe("format", () => {
  const now = new Date(2026, 10, 23, 15, 0);
  const words = { today: "Today", yesterday: "Yesterday" };
  test("day labels", () => {
    expect(dayLabel(new Date(2026, 10, 23, 9).toISOString(), now, words)).toBe("Today");
    expect(dayLabel(new Date(2026, 10, 22, 9).toISOString(), now, words)).toBe("Yesterday");
    expect(dayKey(new Date(2026, 10, 22, 23, 59).toISOString())).toBe("2026-11-22");
  });
  test("when labels", () => {
    const say = (w: string, v: Record<string, string | number>) =>
      `${w}:${Object.values(v).join(",")}`;
    expect(whenLabel(new Date(2026, 10, 23, 15, 20).toISOString(), now, say)).toBe("minutes:20");
    expect(whenLabel(new Date(2026, 10, 24, 9, 0).toISOString(), now, say)).toStartWith(
      "tomorrow:",
    );
  });
});

describe("model picker list", () => {
  const m = examples.modelInfo;
  test("starred first, hidden left out", () => {
    const list = pickerModels([
      { ...m, id: "a", favorite: false },
      { ...m, id: "b", favorite: true },
      { ...m, id: "c", hidden: true, favorite: false },
    ]);
    expect(list.map((x) => x.id)).toEqual(["b", "a"]);
  });
  test("keeps an effort the new model has", () => {
    expect(effortFor({ ...m, efforts: ["low", "high"] }, "high")).toBe("high");
    expect(effortFor({ ...m, efforts: ["low"] }, "high")).toBeNull();
  });
});

describe("card kinds", () => {
  test("a card with the origin save is a save card, whatever its title", () => {
    expect(isSaveCard({ origin: "save" })).toBe(true);
    expect(isSaveCard({ origin: "kivobot" })).toBe(false);
    expect(isSaveCard({ origin: "engine" })).toBe(false);
    // A card from before origins, or an engine's card titled like a save card, is not.
    expect(isSaveCard({})).toBe(false);
  });

  test("an app card names its app; other cards do not", () => {
    const detail = 'App "notion", tool "create_page"';
    expect(appCardName({ toolKind: "mcp", detail, title: 'Notion: Create page (title "x")' })).toBe(
      "Notion",
    );
    expect(appCardName({ toolKind: "mcp", detail: "a tool", title: "Notion: x" })).toBeNull();
    expect(appCardName({ toolKind: "shell", detail, title: "Notion: x" })).toBeNull();
  });
});

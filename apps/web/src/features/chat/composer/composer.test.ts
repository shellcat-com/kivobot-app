import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { ATTACHMENT_LIMITS, type Bot, type Group, LIMITS } from "@kivobot/contracts";
import { contrast, THEME_IDS, THEMES } from "@kivobot/ui";
import { useAppStore } from "../../../state/store";
import { emptyState, groupChatKey } from "../../../state/types";
import { type DraftAttachment, draftOf, useAttachments } from "../../attachments/store";
import { attachPaste } from "./attachPaste";
import { placeholderFor } from "./Composer";
import {
  DRAFT_DAYS,
  DRAFTS_KEY,
  MAX_DRAFT_BYTES,
  MAX_DRAFTS,
  MAX_ONE_DRAFT_BYTES,
  mergeDrafts,
  pruneDrafts,
  readDrafts,
  SENT_MARK_MS,
  type StoredDrafts,
  writeDrafts,
} from "./drafts";
import { fitHeight, growCap, visibleHeight } from "./grow";
import { inputKind, isComposingKey } from "./MessageBox";
import { focusAfter } from "./PasteChip";
import {
  composeMessage,
  countLabel,
  insertAt,
  MAX_PASTES,
  makesChip,
  messageLength,
  overLimit,
  PASTE_CHIP_OVER,
  PASTE_FILE_NAME,
} from "./pastes";
import { adoptDrafts, flushDrafts, liveDraftKeys, storedDrafts, useComposerStore } from "./store";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 24, 12);

/** A local storage in memory, or one that refuses every call. */
function memoryStore(refuse = false) {
  const data = new Map<string, string>();
  return {
    data,
    getItem(key: string) {
      if (refuse) throw new Error("SecurityError");
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      if (refuse) throw new Error("QuotaExceededError");
      data.set(key, value);
    },
    removeItem(key: string) {
      if (refuse) throw new Error("SecurityError");
      data.delete(key);
    },
  };
}

describe("grow cap", () => {
  test("40 % of the window", () => {
    expect(growCap(900, 21, 12)).toBe(360);
    expect(growCap(1200, 21, 12)).toBe(480);
  });

  test("never less than six lines on a short window", () => {
    expect(growCap(300, 21, 12)).toBe(6 * 21 + 12);
    expect(growCap(0, 21, 12)).toBe(138);
  });

  test("the text grows to its height, then scrolls past the cap", () => {
    expect(fitHeight(33, 360)).toEqual({ height: 33, scrolls: false });
    expect(fitHeight(117, 360)).toEqual({ height: 117, scrolls: false });
    expect(fitHeight(360, 360)).toEqual({ height: 360, scrolls: false });
    expect(fitHeight(642, 360)).toEqual({ height: 360, scrolls: true });
  });
});

describe("paste chips", () => {
  test("a paste over 2,000 characters becomes a chip; 2,000 does not", () => {
    expect(PASTE_CHIP_OVER).toBe(2000);
    expect(makesChip("a".repeat(2000), 0)).toBe(false);
    expect(makesChip("a".repeat(2001), 0)).toBe(true);
  });

  test("at most five chips; a sixth long paste stays plain text", () => {
    expect(MAX_PASTES).toBe(5);
    const long = "a".repeat(2001);
    expect(makesChip(long, 4)).toBe(true);
    expect(makesChip(long, 5)).toBe(false);
  });

  test("on send: the typed text, then each chip in the order pasted, one blank line apart", () => {
    const first = `${"x".repeat(2001)}\n`;
    const second = `  ${"y".repeat(2500)}  `;
    expect(composeMessage("  Read these  ", [{ text: first }, { text: second }])).toBe(
      `Read these\n\n${first}\n\n${second}`,
    );
    // Nothing is cut or trimmed inside a chip.
    expect(composeMessage("", [{ text: second }])).toBe(second);
    expect(composeMessage("Just text", [])).toBe("Just text");
    expect(composeMessage("   ", [])).toBe("");
  });

  test("the 100,000 character limit", () => {
    expect(LIMITS.messageText).toBe(100_000);
    expect(overLimit("a".repeat(100_000))).toBe(false);
    expect(overLimit("a".repeat(100_001))).toBe(true);
    const half = { text: "b".repeat(49_999) };
    // 6 + 2 + 49,999 + 2 + 49,999 = 100,008
    expect(overLimit(composeMessage("typed!", [half, half]))).toBe(true);
    expect(overLimit(composeMessage("", [half, half]))).toBe(false);
  });

  test("counts carry thousands separators", () => {
    expect(countLabel(2431)).toBe("2,431");
    expect(countLabel(100001)).toBe("100,001");
    expect(countLabel(999)).toBe("999");
  });

  test("Put in message goes in at the caret, or in place of the selection", () => {
    expect(insertAt("before after", "X", 7)).toEqual({ text: "before Xafter", caret: 8 });
    expect(insertAt("before after", "X", 0, 6)).toEqual({ text: "X after", caret: 1 });
    expect(insertAt("abc", "X", 99)).toEqual({ text: "abcX", caret: 4 });
  });
});

describe("drafts kept across a reload", () => {
  const draft = (text: string, savedAt: number, pastes: string[] = []) => ({
    text,
    pastes,
    savedAt,
  });

  test("drops empty drafts and ones older than seven days", () => {
    const kept = pruneDrafts(
      {
        fresh: draft("hi", NOW - DAY),
        edge: draft("edge", NOW - DRAFT_DAYS * DAY),
        old: draft("old", NOW - DRAFT_DAYS * DAY - 1),
        empty: draft("", NOW - SENT_MARK_MS - 1),
        sent: draft("", NOW - SENT_MARK_MS),
        chipOnly: draft("", NOW, ["x".repeat(2001)]),
      },
      NOW,
    );
    // A draft sent in the last 5 minutes stays as an empty entry, for a second tab to see.
    expect(Object.keys(kept).sort()).toEqual(["chipOnly", "edge", "fresh", "sent"]);
  });

  test("one draft that does not fit is skipped, and smaller, older ones stay", () => {
    const small = draft("small", NOW - 5000);
    const kept = pruneDrafts(
      {
        // 120 KB, then 100 KB: the second does not fit beside the first, the third does.
        first: draft("a".repeat(120 * 1024), NOW),
        second: draft("b".repeat(100 * 1024), NOW - 1000),
        small,
      },
      NOW,
    );
    expect(Object.keys(kept)).toEqual(["first", "small"]);
    expect(kept.small).toEqual(small);
    expect(new TextEncoder().encode(JSON.stringify(kept)).length).toBeLessThanOrEqual(
      MAX_DRAFT_BYTES,
    );
  });

  test("a draft over 150 KB keeps its typed text and leaves its chips out", () => {
    const chips = Array.from({ length: 5 }, () => "p".repeat(60 * 1024));
    const other = draft("other", NOW - 1000);
    const kept = pruneDrafts({ big: draft("typed words", NOW, chips), other }, NOW);
    expect(kept.big).toEqual(draft("typed words", NOW));
    expect(kept.other).toEqual(other);
    // Just under the cap, the chips stay.
    const under = draft("typed", NOW, ["p".repeat(MAX_ONE_DRAFT_BYTES - 200)]);
    expect(pruneDrafts({ under }, NOW).under).toEqual(under);
    // Typed text alone over the cap is not kept, and does not push the others out.
    const long = pruneDrafts({ long: draft("t".repeat(MAX_ONE_DRAFT_BYTES + 1), NOW), other }, NOW);
    expect(Object.keys(long)).toEqual(["other"]);
  });

  test("for each key the newer save wins when two tabs write", () => {
    const stored = { a: draft("theirs, newer", NOW), b: draft("theirs, older", NOW - 10) };
    const merged = mergeDrafts(stored, {
      a: draft("mine, older", NOW - 10),
      b: draft("mine, newer", NOW),
      c: draft("mine only", NOW),
    });
    expect(merged.a?.text).toBe("theirs, newer");
    expect(merged.b?.text).toBe("mine, newer");
    expect(merged.c?.text).toBe("mine only");
    // A draft sent in another tab is not written back by a tab that holds the old words.
    const sent = mergeDrafts({ a: draft("", NOW) }, { a: draft("old words", NOW - 10) });
    expect(sent.a).toEqual(draft("", NOW));
  });

  test("keeps the newest 50", () => {
    const many: StoredDrafts = {};
    for (let i = 0; i < 60; i++) many[`bot${i}`] = draft(`draft ${i}`, NOW - i * 1000);
    const kept = pruneDrafts(many, NOW);
    expect(Object.keys(kept)).toHaveLength(MAX_DRAFTS);
    expect(kept.bot0).toBeDefined();
    expect(kept.bot49).toBeDefined();
    expect(kept.bot50).toBeUndefined();
  });

  test("keeps 200 KB in all, dropping the oldest first", () => {
    const big = "z".repeat(60 * 1024);
    const drafts: StoredDrafts = {
      newest: draft(big, NOW),
      second: draft(big, NOW - 1),
      third: draft(big, NOW - 2),
      oldest: draft(big, NOW - 3),
    };
    const kept = pruneDrafts(drafts, NOW);
    expect(Object.keys(kept)).toEqual(["newest", "second", "third"]);
    expect(new TextEncoder().encode(JSON.stringify(kept)).length).toBeLessThanOrEqual(
      MAX_DRAFT_BYTES,
    );
    // The size is the stored JSON's, in bytes: a draft of many-byte letters counts as such.
    const wide = pruneDrafts({ a: draft("é".repeat(110 * 1024), NOW) }, NOW);
    expect(wide).toEqual({});
  });

  test("writes and reads back, and drops a damaged entry", () => {
    const store = memoryStore();
    writeDrafts({ kivo: draft("Hello", NOW, ["p".repeat(3000)]) }, NOW, store);
    expect(readDrafts(NOW, store)).toEqual({ kivo: draft("Hello", NOW, ["p".repeat(3000)]) });
    store.setItem(
      DRAFTS_KEY,
      JSON.stringify({ kivo: draft("ok", NOW), bad: { text: 1 }, worse: null }),
    );
    expect(readDrafts(NOW, store)).toEqual({ kivo: draft("ok", NOW) });
    store.setItem(DRAFTS_KEY, "{not json");
    expect(readDrafts(NOW, store)).toEqual({});
    // Nothing left to keep clears the key.
    writeDrafts({ kivo: draft("", NOW - SENT_MARK_MS - 1) }, NOW, store);
    expect(store.data.has(DRAFTS_KEY)).toBe(false);
  });

  test("storage that refuses only loses the reload copy", () => {
    const store = memoryStore(true);
    expect(() => writeDrafts({ kivo: draft("Hello", NOW) }, NOW, store)).not.toThrow();
    expect(readDrafts(NOW, store)).toEqual({});
    expect(readDrafts(NOW, null)).toEqual({});
  });
});

describe("the draft store", () => {
  const g = globalThis as { localStorage?: unknown };
  let before: unknown;
  let store: ReturnType<typeof memoryStore>;

  beforeEach(() => {
    before = g.localStorage;
    store = memoryStore();
    g.localStorage = store;
    useComposerStore.setState({ drafts: {}, pastes: {}, savedAt: {} });
    // Start each test with nothing waiting to be written.
    flushDrafts();
    store.data.clear();
  });
  afterEach(() => {
    g.localStorage = before;
    useAppStore.setState(emptyState());
  });

  const saved = () => JSON.parse(store.data.get(DRAFTS_KEY) ?? "{}") as StoredDrafts;
  /** What another tab would write. */
  const otherTabWrites = (drafts: StoredDrafts) =>
    store.setItem(DRAFTS_KEY, JSON.stringify({ ...saved(), ...drafts }));

  test("writes only when a draft changed, and leaves another tab's drafts alone", () => {
    flushDrafts();
    expect(store.data.has(DRAFTS_KEY)).toBe(false);
    const s = useComposerStore.getState();
    s.setDraft("kivo", "from this tab");
    flushDrafts();
    otherTabWrites({ penny: { text: "from the other tab", pastes: [], savedAt: Date.now() } });
    // Nothing changed here, so nothing is written.
    const before = store.data.get(DRAFTS_KEY);
    flushDrafts();
    expect(store.data.get(DRAFTS_KEY)).toBe(before);
    // A change here writes this draft and keeps the other tab's.
    s.setDraft("kivo", "from this tab, again");
    flushDrafts();
    expect(saved().kivo?.text).toBe("from this tab, again");
    expect(saved().penny?.text).toBe("from the other tab");
  });

  test("a newer draft from another tab is not overwritten, and this tab takes it over", () => {
    const s = useComposerStore.getState();
    s.setDraft("kivo", "older words");
    const newer = { text: "newer words", pastes: ["p".repeat(2500)], savedAt: Date.now() + 1000 };
    otherTabWrites({ kivo: newer });
    flushDrafts();
    expect(saved().kivo).toEqual(newer);
    // The `storage` event hands the copy to this tab.
    adoptDrafts(readDrafts(Date.now()));
    const now = useComposerStore.getState();
    expect(now.drafts.kivo).toBe("newer words");
    expect(now.pastes.kivo?.map((p) => p.text)).toEqual(["p".repeat(2500)]);
    // Taking it over is not a change of this tab's own, so nothing is written back.
    const before = store.data.get(DRAFTS_KEY);
    flushDrafts();
    expect(store.data.get(DRAFTS_KEY)).toBe(before);
    // An older entry does not replace what this tab holds.
    adoptDrafts({ kivo: { text: "stale", pastes: [], savedAt: 1 } });
    expect(useComposerStore.getState().drafts.kivo).toBe("newer words");
  });

  test("a draft sent in one tab does not come back from another", () => {
    // Both tabs hold the draft. This one stands for the tab that did not send.
    const s = useComposerStore.getState();
    s.setDraft("kivo", "sent from the other tab");
    flushDrafts();
    // The other tab sends: it leaves an empty entry with a newer time.
    const mark = { text: "", pastes: [], savedAt: Date.now() + 1000 };
    otherTabWrites({ kivo: mark });
    // This tab writes something else. The sent draft stays gone.
    s.setDraft("penny", "another draft");
    flushDrafts();
    expect(saved().kivo).toEqual(mark);
    expect(readDrafts(Date.now() + 1000)).toHaveProperty("penny");
    // The `storage` event clears the old words here as well.
    adoptDrafts(readDrafts(Date.now() + 1000));
    expect(useComposerStore.getState().drafts.kivo).toBe("");
    // After 5 minutes the empty entry is dropped from the copy.
    expect(readDrafts(Date.now() + 1000 + SENT_MARK_MS + 1).kivo).toBeUndefined();
  });

  test("a draft too big for the copy stays whole in the page", () => {
    const s = useComposerStore.getState();
    s.setDraft("kivo", "typed words");
    for (let i = 0; i < 5; i++) s.addPaste("kivo", `${i}`.repeat(60 * 1024));
    s.setDraft("penny", "small");
    flushDrafts();
    expect(saved().kivo?.text).toBe("typed words");
    expect(saved().kivo?.pastes).toEqual([]);
    expect(saved().penny?.text).toBe("small");
    expect(useComposerStore.getState().pastes.kivo).toHaveLength(5);
  });

  test("drafts of bots and groups that are gone are dropped", () => {
    const s = useComposerStore.getState();
    s.setDraft("kivo", "stays");
    s.setDraft("gone-bot", "goes");
    s.addPaste("gone-bot", "p".repeat(2500));
    s.setDraft(groupChatKey("team"), "stays too");
    s.setDraft(groupChatKey("gone-group"), "goes too");
    flushDrafts();
    expect(liveDraftKeys({ kivo: {} }, { team: {} })).toEqual(
      new Set(["kivo", groupChatKey("team")]),
    );
    // The bot list loads.
    useAppStore.setState({
      ready: true,
      bots: { kivo: {} as Bot, later: {} as Bot },
      groups: { team: {} as Group },
    });
    const now = useComposerStore.getState();
    expect(Object.keys(now.drafts).sort()).toEqual([groupChatKey("team"), "kivo"].sort());
    expect(now.pastes["gone-bot"]).toBeUndefined();
    expect(now.savedAt["gone-bot"]).toBeUndefined();
    // The copy drops them too, as empty entries, so another tab does not write them back.
    flushDrafts();
    expect(saved()["gone-bot"]?.text).toBe("");
    expect(saved().kivo?.text).toBe("stays");
    // A bot is deleted later.
    useComposerStore.getState().setDraft("later", "a draft for a bot deleted next");
    useAppStore.setState({ bots: { kivo: {} as Bot } });
    expect(useComposerStore.getState().drafts.later).toBeUndefined();
    // Before the first snapshot, nothing is dropped.
    useAppStore.setState(emptyState());
    expect(useComposerStore.getState().drafts.kivo).toBe("stays");
  });

  test("keeps text and chips per bot, and a sent draft clears its copy", () => {
    const s = useComposerStore.getState();
    s.setDraft("kivo", "Kivo's draft");
    expect(s.addPaste("kivo", "p".repeat(2500))).toBe(true);
    s.setDraft("penny", "Penny's draft");
    flushDrafts();
    const saved = JSON.parse(store.data.get(DRAFTS_KEY) ?? "{}") as StoredDrafts;
    expect(saved.kivo?.text).toBe("Kivo's draft");
    expect(saved.kivo?.pastes).toEqual(["p".repeat(2500)]);
    expect(saved.penny?.text).toBe("Penny's draft");

    s.setDraft("kivo", "");
    s.setPastes("kivo", []);
    flushDrafts();
    const after = JSON.parse(store.data.get(DRAFTS_KEY) ?? "{}") as StoredDrafts;
    // Its words are gone. An empty entry with the time stays for a while (see below).
    expect(after.kivo).toEqual({ text: "", pastes: [], savedAt: expect.any(Number) });
    expect(after.penny?.text).toBe("Penny's draft");
  });

  test("a sixth chip is refused", () => {
    const s = useComposerStore.getState();
    for (let i = 0; i < 5; i++) expect(s.addPaste("kivo", `${i}`.repeat(2001))).toBe(true);
    expect(s.addPaste("kivo", "6".repeat(2001))).toBe(false);
    expect(useComposerStore.getState().pastes.kivo).toHaveLength(5);
  });

  test("the stored shape is {text, pastes, savedAt}", () => {
    const shape = storedDrafts({
      drafts: { kivo: "hi" },
      pastes: { kivo: [{ id: "paste-1", text: "long" }] },
      savedAt: { kivo: NOW },
    });
    expect(shape).toEqual({ kivo: { text: "hi", pastes: ["long"], savedAt: NOW } });
  });
});

describe("placeholder", () => {
  const bot = { name: "Kivo" };

  test("names the keys on a pointer device, and stays short on touch", () => {
    expect(placeholderFor(bot, null, "pointer")).toBe(
      "Message Kivo · Enter to send, Shift+Enter for a new line",
    );
    expect(placeholderFor(bot, null, "touch")).toBe("Message Kivo");
    expect(inputKind(true)).toBe("touch");
    expect(inputKind(false)).toBe("pointer");
  });

  test("a card that waits for the user still sets it", () => {
    expect(placeholderFor(bot, "question", "pointer")).toBe(
      "Type your answer, or talk about something else",
    );
    expect(placeholderFor(bot, "approval", "touch")).toBe("Waiting for your answer");
  });
});

describe("Attach as a file", () => {
  const realFetch = globalThis.fetch;
  let uploads = 0;
  const answer = (status: number, body: unknown) => {
    globalThis.fetch = (async () => {
      uploads += 1;
      return new Response(JSON.stringify(body), { status });
    }) as unknown as typeof fetch;
  };

  beforeEach(() => {
    uploads = 0;
    useAttachments.setState({ drafts: {}, problems: {} });
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  test("true once the file is attached, so the chip may go", async () => {
    answer(200, {
      ok: true,
      attachment: { id: "att1", name: PASTE_FILE_NAME, bytes: 3000, kind: "file" },
    });
    expect(await attachPaste("kivo", "x".repeat(3000))).toBe(true);
    expect(draftOf("kivo").map((d) => [d.name, d.status])).toEqual([[PASTE_FILE_NAME, "ready"]]);
  });

  test("false when the upload fails, and the reason is shown", async () => {
    answer(500, { message: "The disk is full." });
    expect(await attachPaste("kivo", "x".repeat(3000))).toBe(false);
    expect(draftOf("kivo")).toHaveLength(0);
    expect(useAttachments.getState().problems.kivo).toHaveLength(1);
    expect(useAttachments.getState().problems.kivo?.[0]).toContain("The disk is full.");
  });

  test("false at once when the message already has ten files", async () => {
    answer(200, {});
    const full = Array.from({ length: ATTACHMENT_LIMITS.perMessage }, (_, i) => ({
      key: `full${i}`,
      name: `${i}.txt`,
      bytes: 1,
      kind: "file",
      status: "ready",
      attachment: null,
      previewUrl: null,
    })) satisfies DraftAttachment[];
    useAttachments.setState({ drafts: { kivo: full } });
    expect(await attachPaste("kivo", "x".repeat(3000))).toBe(false);
    expect(uploads).toBe(0);
    expect(useAttachments.getState().problems.kivo).toHaveLength(1);
  });
});

describe("small rules", () => {
  test("Enter does not send while an input method composes, in WebKit too", () => {
    expect(isComposingKey({ keyCode: 13, nativeEvent: { isComposing: false } })).toBe(false);
    expect(isComposingKey({ keyCode: 13, nativeEvent: { isComposing: true } })).toBe(true);
    // WebKit: the composition has ended by the key event, and the key code is 229.
    expect(isComposingKey({ keyCode: 229, nativeEvent: { isComposing: false } })).toBe(true);
  });

  test("when a chip leaves, focus goes to the next chip, else the last, else the text", () => {
    expect(focusAfter(["a", "c"], 1, "text")).toBe("c");
    expect(focusAfter(["a", "b"], 2, "text")).toBe("b");
    expect(focusAfter([], 0, "text")).toBe("text");
    expect(focusAfter(undefined, 0, "text")).toBe("text");
  });

  test("the message's length is counted without building the message", () => {
    const chips = [{ text: `${"x".repeat(2001)}\n` }, { text: "" }, { text: "  y  " }];
    for (const typed of ["", "   ", "  Read these  ", "one\n\ntwo"]) {
      expect(messageLength(typed, chips)).toBe(composeMessage(typed, chips).length);
      expect(messageLength(typed, [])).toBe(composeMessage(typed, []).length);
    }
    expect(overLimit(100_000)).toBe(false);
    expect(overLimit(100_001)).toBe(true);
  });

  test("the cap follows the height the user can see", () => {
    expect(visibleHeight({ innerHeight: 844, visualViewport: { height: 508 } })).toBe(508);
    expect(visibleHeight({ innerHeight: 844, visualViewport: null })).toBe(844);
    expect(visibleHeight({ innerHeight: 844 })).toBe(844);
    expect(visibleHeight(undefined)).toBe(800);
  });
});

describe("focus border", () => {
  test("the accent reaches 3:1 against the box in every theme, light and dark", () => {
    for (const id of THEME_IDS) {
      for (const scheme of ["light", "dark"] as const) {
        const set = THEMES[id][scheme];
        expect(contrast(set.accent, set["surface-2"])).toBeGreaterThanOrEqual(3);
      }
    }
  });
});

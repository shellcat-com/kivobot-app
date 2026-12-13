import { describe, expect, test } from "bun:test";
import type { Item } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { applyEvent } from "../../../state/apply";
import { emptyState } from "../../../state/types";

// The two web-store changes this task made in state/apply.ts: items are inserted at their
// sorted place, and an item that keeps its place leaves the chat's id list as it was.

const bot = examples.ids.bot;
function msg(id: string, createdAt: string, patch: Partial<Item> = {}): Item {
  return {
    ...examples.items.bot_message,
    id,
    botId: bot,
    createdAt,
    updatedAt: createdAt,
    ...patch,
  } as Item;
}

function play(items: Item[]) {
  let state = { ...emptyState(), lastSeq: 0 };
  let seq = 0;
  for (const item of items) state = applyEvent(state, ++seq, { type: "item.added", item });
  return { state, seq };
}

describe("chat order in the store", () => {
  test("inserts out-of-order items at their sorted place", () => {
    const { state } = play([
      msg("c", "2026-11-23T10:00:03Z"),
      msg("a", "2026-11-23T10:00:01Z"),
      msg("b", "2026-11-23T10:00:02Z"),
      msg("b2", "2026-11-23T10:00:02Z"),
    ]);
    expect(state.chats[bot]?.ids).toEqual(["a", "b", "b2", "c"]);
  });

  test("an update that keeps the place keeps the same id list", () => {
    const { state, seq } = play([
      msg("a", "2026-11-23T10:00:01Z"),
      msg("b", "2026-11-23T10:00:02Z"),
    ]);
    const before = state.chats[bot]?.ids;
    const next = applyEvent(state, seq + 1, {
      type: "item.updated",
      item: msg("a", "2026-11-23T10:00:01Z", { text: "changed" } as Partial<Item>),
    });
    expect(next.chats[bot]?.ids).toBe(before as string[]);
    expect(next.chats).toBe(state.chats);
  });

  test("a queued message that starts moves after the reply it waited for", () => {
    const { state, seq } = play([
      msg("q", "2026-11-23T10:00:01Z", { kind: "user_message", queued: true } as Partial<Item>),
      msg("r", "2026-11-23T10:00:02Z"),
    ]);
    const moved = applyEvent(state, seq + 1, {
      type: "item.updated",
      item: msg("q", "2026-11-23T10:00:05Z", {
        kind: "user_message",
        queued: false,
      } as Partial<Item>),
    });
    expect(moved.chats[bot]?.ids).toEqual(["r", "q"]);
  });

  test("2,000 items in order build without a full sort per event", () => {
    const items = Array.from({ length: 2000 }, (_, i) =>
      msg(
        `i${String(i).padStart(5, "0")}`,
        new Date(Date.UTC(2026, 10, 23, 0, 0, i)).toISOString(),
      ),
    );
    const started = performance.now();
    const { state } = play(items);
    const ms = performance.now() - started;
    expect(state.chats[bot]?.ids).toHaveLength(2000);
    expect(ms).toBeLessThan(2000);
  });
});

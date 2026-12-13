import type { Item, ToolCallItem, ToolKind, UserMessageItem } from "@kivobot/contracts";
import { dayKey } from "./format";

// Turns a chat's items into the rows the transcript draws: date separators, single items,
// activity groups (consecutive tool calls), and the queue under the active reply.

export type Row =
  | { type: "day"; key: string; at: string }
  | { type: "item"; key: string; item: Item }
  | { type: "activity"; key: string; tools: ToolCallItem[] }
  | { type: "queued"; key: string; item: UserMessageItem };

/** A user message that waits for its run. It is drawn under the active reply, not in order. */
export function isQueued(item: Item): item is UserMessageItem {
  return item.kind === "user_message" && item.queued;
}

export function buildRows(items: readonly Item[]): Row[] {
  const rows: Row[] = [];
  const queued: Row[] = [];
  let day: string | null = null;
  let group: ToolCallItem[] | null = null;

  for (const item of items) {
    if (isQueued(item)) {
      queued.push({ type: "queued", key: `queued:${item.id}`, item });
      continue;
    }
    const key = dayKey(item.createdAt);
    if (key !== day) {
      day = key;
      group = null;
      rows.push({ type: "day", key: `day:${key}`, at: item.createdAt });
    }
    if (item.kind === "tool_call") {
      if (group === null) {
        group = [item];
        rows.push({ type: "activity", key: `activity:${item.id}`, tools: group });
      } else {
        group.push(item);
      }
      continue;
    }
    group = null;
    rows.push({ type: "item", key: item.id, item });
  }
  return [...rows, ...queued];
}

export interface ActivityPart {
  kind: ToolKind;
  count: number;
}

export interface ActivitySummary {
  /** Counts per tool kind, in the order each kind first appears. */
  parts: ActivityPart[];
  failed: number;
  denied: number;
  /** The tool still running, if any. */
  running: ToolCallItem | null;
}

export function summarizeActivity(tools: readonly ToolCallItem[]): ActivitySummary {
  const counts = new Map<ToolKind, number>();
  let failed = 0;
  let denied = 0;
  let running: ToolCallItem | null = null;
  for (const tool of tools) {
    counts.set(tool.toolKind, (counts.get(tool.toolKind) ?? 0) + 1);
    if (tool.status === "failed") failed++;
    if (tool.status === "denied") denied++;
    if (tool.status === "running") running = tool;
  }
  return {
    parts: [...counts].map(([kind, count]) => ({ kind, count })),
    failed,
    denied,
    running,
  };
}

/** The row the transcript keeps on screen while it grows: the newest row outside the queue. */
export function anchorIndex(rows: readonly Row[]): number {
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i]?.type !== "queued") return i;
  return -1;
}

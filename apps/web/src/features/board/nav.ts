import type { BoardColumn } from "@kivobot/contracts";

// Arrow keys on the board: Up and Down move between cards in a column, Left and Right
// move to the next column that has cards, at the same row or the last one. Home and End
// jump to the first and last card of the column. Pure, so it is easy to test.

export interface CardPos {
  column: BoardColumn;
  index: number;
}

export type NavKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" | "Home" | "End";

export function isNavKey(key: string): key is NavKey {
  return ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"].includes(key);
}

/** Where focus goes next, or null when it stays. `sizes` is the card count per column. */
export function nextPos(
  pos: CardPos,
  key: NavKey,
  order: readonly BoardColumn[],
  sizes: Record<BoardColumn, number>,
): CardPos | null {
  const size = sizes[pos.column];
  switch (key) {
    case "ArrowUp":
      return pos.index > 0 ? { column: pos.column, index: pos.index - 1 } : null;
    case "ArrowDown":
      return pos.index < size - 1 ? { column: pos.column, index: pos.index + 1 } : null;
    case "Home":
      return size > 0 && pos.index !== 0 ? { column: pos.column, index: 0 } : null;
    case "End":
      return size > 0 && pos.index !== size - 1 ? { column: pos.column, index: size - 1 } : null;
    case "ArrowLeft":
    case "ArrowRight": {
      const step = key === "ArrowLeft" ? -1 : 1;
      for (let i = order.indexOf(pos.column) + step; i >= 0 && i < order.length; i += step) {
        const column = order[i] as BoardColumn;
        const n = sizes[column];
        if (n > 0) return { column, index: Math.min(pos.index, n - 1) };
      }
      return null;
    }
  }
}

/**
 * The run whose card takes Tab: the last focused one while it is in a column on screen,
 * else the first card. `ids` is each column's run ids in reading order.
 */
export function tabStopRun(
  ids: Record<BoardColumn, string[]>,
  visible: readonly BoardColumn[],
  focusedRunId: string | null,
): string | null {
  if (focusedRunId !== null && visible.some((c) => ids[c].includes(focusedRunId))) {
    return focusedRunId;
  }
  for (const column of visible) {
    const first = ids[column][0];
    if (first !== undefined) return first;
  }
  return null;
}

/** True for a field where Esc belongs to the typing, not to the board. */
export function isTextEntry(target: Element): boolean {
  return (
    target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])") !==
    null
  );
}

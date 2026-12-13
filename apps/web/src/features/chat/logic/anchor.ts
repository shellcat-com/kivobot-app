// Keeping the reader's place when rows arrive above (master plan 8.10). The place is one
// message or activity row and how far its top is from the top of the view. The "older" row
// and day rows are never the anchor: they are replaced or moved when an older page loads.

export interface ScrollAnchor {
  key: string;
  index: number;
  /** The row's top minus scrollTop. */
  delta: number;
}

/** A row the virtualizer drew. */
export interface DrawnRow {
  key: string | number | bigint;
  index: number;
  start: number;
  end: number;
}

/** Row types that keep their key when older items load. */
export function canAnchor(type: string | undefined): boolean {
  return type === "item" || type === "activity";
}

/** The first message or activity row that reaches below the top of the view. */
export function pickAnchor(
  drawn: readonly DrawnRow[],
  typeAt: (index: number) => string | undefined,
  scrollTop: number,
): ScrollAnchor | null {
  const first = drawn.find((v) => v.end > scrollTop && canAnchor(typeAt(v.index)));
  return first
    ? { key: String(first.key), index: first.index, delta: first.start - scrollTop }
    : null;
}

/** Where to scroll so the anchor row sits where it was, or null when it did not move. */
export function restoreTop(anchor: ScrollAnchor, index: number, start: number): number | null {
  if (index < 0 || index === anchor.index) return null;
  return start - anchor.delta;
}

// A double-click on one card must not answer the next one. When a card takes the place of
// another, pointer clicks on it are ignored for a moment. The keyboard works at once.

/** How long a card that replaced another ignores pointer clicks, in ms. */
export const CARD_GUARD_MS = 400;

export interface CardGuard {
  /** The card on show, or null when there is none. */
  id: string | null;
  /** When the last card left with nothing after it. */
  leftAt: number;
  /** Pointer clicks before this time are ignored. */
  until: number;
}

export const NO_CARD: CardGuard = { id: null, leftAt: Number.NEGATIVE_INFINITY, until: 0 };

/** The guard after the card on show changes to `id` at `now`. */
export function nextGuard(guard: CardGuard, id: string | null, now: number): CardGuard {
  if (id === guard.id) return guard;
  if (id === null) return { id: null, leftAt: now, until: 0 };
  const replaces = guard.id !== null || now - guard.leftAt < CARD_GUARD_MS;
  return { id, leftAt: guard.leftAt, until: replaces ? now + CARD_GUARD_MS : 0 };
}

/** A click from a pointer has `detail` above 0. A click from Enter or Space has 0. */
export function ignoresClick(guard: CardGuard, detail: number, now: number): boolean {
  return detail > 0 && now < guard.until;
}

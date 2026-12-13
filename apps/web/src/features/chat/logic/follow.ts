// How the transcript follows a reply (master plan 8.10). It follows while the reply fits in
// the view. When the reply grows past the view, it keeps the start of that reply on screen
// and offers "Jump to latest". It never pulls a reader who scrolled up.

/** How close to the end still counts as "at the end", in px. */
export const END_SLACK = 24;

export function isAtEnd(scrollTop: number, clientHeight: number, scrollHeight: number): boolean {
  return scrollHeight - scrollTop - clientHeight <= END_SLACK;
}

export interface GrowInput {
  /** The reader was at the end before the content grew. */
  following: boolean;
  scrollTop: number;
  clientHeight: number;
  scrollHeight: number;
  /** The top of the newest reply row, and its key. */
  anchorStart: number | null;
  anchorKey: string | null;
  /** A row the reader chose to follow past its start, with Jump to latest. */
  releasedKey: string | null;
  /** Space kept above the reply's start when it is pinned. */
  topGap: number;
}

export interface GrowResult {
  /** Where to scroll, or null to stay. */
  scrollTo: number | null;
  following: boolean;
}

export function onGrow(input: GrowInput): GrowResult {
  if (!input.following) return { scrollTo: null, following: false };
  const end = Math.max(0, input.scrollHeight - input.clientHeight);
  if (input.anchorStart !== null && input.anchorKey !== input.releasedKey) {
    const pin = Math.max(0, input.anchorStart - input.topGap);
    if (end > pin) {
      // Never scroll backwards to pin: the reader was at the end, below the pin.
      return { scrollTo: Math.max(pin, Math.min(input.scrollTop, end)), following: false };
    }
  }
  return { scrollTo: end, following: true };
}

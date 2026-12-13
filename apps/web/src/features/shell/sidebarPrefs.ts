// The roster's fold and width. Kept per device in local storage, since one person may want
// the rail on a laptop and the full roster on a big screen.

export const SIDEBAR_CACHE_KEY = "kivobot.sidebar";
export const SIDEBAR_WIDTH_KEY = "kivobot.sidebarWidth";

/** The full roster's width range in px (T48). The default matches `--roster-width`. */
export const SIDEBAR_MIN = 240;
export const SIDEBAR_MAX = 420;
export const SIDEBAR_DEFAULT = 288;
/** The rail's width in px. */
export const RAIL_WIDTH = 64;
/** The chat column never gets narrower than this because of the roster. */
export const CHAT_MIN = 480;
/** Letting go of a drag below this width folds the roster to the rail. */
export const FOLD_BELOW = 180;
/** How far one arrow key moves the edge, and with Shift. */
export const STEP = 16;
export const BIG_STEP = 48;

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function readSidebarCollapsed(): boolean {
  try {
    return storage()?.getItem(SIDEBAR_CACHE_KEY) === "rail";
  } catch {
    return false;
  }
}

export function writeSidebarCollapsed(collapsed: boolean): void {
  try {
    storage()?.setItem(SIDEBAR_CACHE_KEY, collapsed ? "rail" : "full");
  } catch {
    // A private window may refuse storage. The choice then lasts until the page closes.
  }
}

/** True for a whole number of px inside the allowed range. */
export function isSidebarWidth(value: unknown): value is number {
  return (
    typeof value === "number" &&
    Number.isInteger(value) &&
    value >= SIDEBAR_MIN &&
    value <= SIDEBAR_MAX
  );
}

/** The stored width, or the default when nothing valid is stored. */
export function readSidebarWidth(): number {
  try {
    const raw = storage()?.getItem(SIDEBAR_WIDTH_KEY);
    if (raw === null || raw === undefined || raw.trim() === "") return SIDEBAR_DEFAULT;
    const value = Number(raw);
    return isSidebarWidth(value) ? value : SIDEBAR_DEFAULT;
  } catch {
    return SIDEBAR_DEFAULT;
  }
}

export function writeSidebarWidth(width: number): void {
  try {
    storage()?.setItem(SIDEBAR_WIDTH_KEY, String(width));
  } catch {
    // As above: the width then lasts until the page closes.
  }
}

/**
 * The widest the roster may be in a window `viewport` px wide, when `reserved` px beside the
 * chat are taken by something else (the details panel from 1200 px). It keeps the chat at
 * CHAT_MIN or more, and never goes below SIDEBAR_MIN.
 */
export function maxSidebarWidth(viewport: number, reserved = 0): number {
  const room = Math.floor(viewport - CHAT_MIN - reserved);
  return Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, room));
}

/** A width inside SIDEBAR_MIN and `max`, in whole px. */
export function clampSidebarWidth(width: number, max = SIDEBAR_MAX): number {
  return Math.round(Math.min(max, Math.max(SIDEBAR_MIN, width)));
}

/** What letting go of a drag at `width` does: fold the roster, or keep a new width. */
export function dragResult(width: number, max: number): { fold: true } | { width: number } {
  if (width < FOLD_BELOW) return { fold: true };
  return { width: clampSidebarWidth(width, max) };
}

/**
 * The width a key on the resize edge asks for, or null when the key does nothing there.
 * Left and Right move 16 px, 48 px with Shift; Home and End go to the ends; Enter resets.
 */
export function separatorKey(
  key: string,
  shift: boolean,
  width: number,
  max: number,
): number | null {
  const step = shift ? BIG_STEP : STEP;
  switch (key) {
    case "ArrowLeft":
      return clampSidebarWidth(width - step, max);
    case "ArrowRight":
      return clampSidebarWidth(width + step, max);
    case "Home":
      return SIDEBAR_MIN;
    case "End":
      return max;
    case "Enter":
      return clampSidebarWidth(SIDEBAR_DEFAULT, max);
    default:
      return null;
  }
}

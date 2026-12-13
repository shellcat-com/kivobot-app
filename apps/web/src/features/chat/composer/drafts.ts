// Drafts survive a reload (T47). Each message box's draft is kept in local storage under
// `kivobot.drafts`: its text, its paste chips, and when it was saved. At most 50 drafts and
// 200 KB in all, and none older than 7 days. One draft takes at most 150 KB: over that its
// chips are left out of the copy and the typed text stays. A draft that does not fit is
// skipped, so smaller ones are still kept. Attachments are not kept; their uploads expire on
// their own. Storage that refuses only loses the reload copy.
//
// A draft that was sent or cleared stays for 5 minutes as an empty entry with its time. A
// second tab that still holds the old words sees the newer empty entry and does not write
// them back.

export const DRAFTS_KEY = "kivobot.drafts";
export const MAX_DRAFTS = 50;
export const MAX_DRAFT_BYTES = 200 * 1024;
/** The most one draft may take in the copy. */
export const MAX_ONE_DRAFT_BYTES = 150 * 1024;
export const DRAFT_DAYS = 7;
/** How long the empty entry of a sent draft is kept. */
export const SENT_MARK_MS = 5 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export interface StoredDraft {
  text: string;
  pastes: string[];
  savedAt: number;
}

export type StoredDrafts = Record<string, StoredDraft>;

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function storage(): Store | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function bytes(value: string): number {
  return new TextEncoder().encode(value).length;
}

/** The size of one `"key":{...}` entry in the stored JSON. */
function entryBytes(key: string, d: StoredDraft): number {
  return bytes(`${JSON.stringify(key)}:${JSON.stringify(d)}`);
}

function isDraft(value: unknown): value is StoredDraft {
  if (typeof value !== "object" || value === null) return false;
  const d = value as Record<string, unknown>;
  return (
    typeof d.text === "string" &&
    Array.isArray(d.pastes) &&
    d.pastes.every((p) => typeof p === "string") &&
    typeof d.savedAt === "number" &&
    Number.isFinite(d.savedAt)
  );
}

/** True for the empty entry a sent or cleared draft leaves behind. */
export function isSentMark(d: StoredDraft): boolean {
  return d.text.length === 0 && d.pastes.length === 0;
}

/**
 * One draft as the copy keeps it, with its size. Over 150 KB the chips are left out. Null
 * when the typed text alone is still over 150 KB.
 */
function fitOne(key: string, d: StoredDraft): { draft: StoredDraft; size: number } | null {
  const size = entryBytes(key, d);
  if (size <= MAX_ONE_DRAFT_BYTES) return { draft: d, size };
  if (d.pastes.length === 0 || d.text.length === 0) return null;
  const slim = { text: d.text, pastes: [], savedAt: d.savedAt };
  const slimSize = entryBytes(key, slim);
  return slimSize <= MAX_ONE_DRAFT_BYTES ? { draft: slim, size: slimSize } : null;
}

/**
 * The entries to keep. Drafts: none older than 7 days, the newest 50, each at most 150 KB,
 * and 200 KB in all. The newest go in first, and one that does not fit is skipped, so a
 * smaller, older one can still stay. Empty entries of sent drafts stay for 5 minutes.
 */
export function pruneDrafts(drafts: StoredDrafts, now: number): StoredDrafts {
  const oldest = now - DRAFT_DAYS * DAY_MS;
  const entries = Object.entries(drafts);
  const marks = entries.filter(([, d]) => isSentMark(d) && d.savedAt >= now - SENT_MARK_MS);
  const live = entries
    .filter(([, d]) => !isSentMark(d) && d.savedAt >= oldest)
    .sort(([, a], [, b]) => b.savedAt - a.savedAt)
    .slice(0, MAX_DRAFTS);
  const kept: Array<[string, StoredDraft]> = [];
  // `{}` and the commas between entries. The marks are small and go in first.
  let total = 2;
  for (const [key, d] of marks) {
    kept.push([key, d]);
    total += entryBytes(key, d) + 1;
  }
  for (const [key, d] of live) {
    const fit = fitOne(key, d);
    if (!fit || total + fit.size + 1 > MAX_DRAFT_BYTES + 1) continue;
    kept.push([key, fit.draft]);
    total += fit.size + 1;
  }
  return Object.fromEntries(kept);
}

/**
 * What the copy holds: drafts, and the empty entries of drafts sent in the last 5 minutes.
 * Damaged entries are dropped.
 */
export function readDrafts(now: number, store: Store | null = storage()): StoredDrafts {
  try {
    const raw = store?.getItem(DRAFTS_KEY);
    if (!raw) return {};
    const value: unknown = JSON.parse(raw);
    if (typeof value !== "object" || value === null || Array.isArray(value)) return {};
    const out: StoredDrafts = {};
    for (const [key, draft] of Object.entries(value)) {
      if (isDraft(draft))
        out[key] = { text: draft.text, pastes: draft.pastes, savedAt: draft.savedAt };
    }
    return pruneDrafts(out, now);
  } catch {
    return {};
  }
}

/**
 * Puts this page's changed drafts into what the copy holds. For each key the newer `savedAt`
 * wins, so a second tab's newer draft, or its newer empty entry, is not overwritten.
 */
export function mergeDrafts(stored: StoredDrafts, changed: StoredDrafts): StoredDrafts {
  const out = { ...stored };
  for (const [key, mine] of Object.entries(changed)) {
    const theirs = out[key];
    if (!theirs || mine.savedAt >= theirs.savedAt) out[key] = mine;
  }
  return out;
}

/** Keeps the drafts for the next page, within the limits. */
export function writeDrafts(
  drafts: StoredDrafts,
  now: number,
  store: Store | null = storage(),
): void {
  try {
    const kept = pruneDrafts(drafts, now);
    if (Object.keys(kept).length === 0) store?.removeItem(DRAFTS_KEY);
    else store?.setItem(DRAFTS_KEY, JSON.stringify(kept));
  } catch {
    // Private mode or a full disk: a reload loses the draft, as before T47.
  }
}

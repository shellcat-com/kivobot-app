import { create } from "zustand";
import { useAppStore } from "../../../state/store";
import { groupChatKey } from "../../../state/types";
import {
  DRAFTS_KEY,
  isSentMark,
  mergeDrafts,
  readDrafts,
  type StoredDrafts,
  writeDrafts,
} from "./drafts";
import { MAX_PASTES, type PasteChip, pasteId } from "./pastes";

// The message box's draft for each bot, kept while the user moves between chats and, since
// T47, across a reload (drafts.ts). A draft is the typed text and the paste chips. Other parts
// of the chat (a question's "Something else", message actions such as Quote in reply) reach
// the box through `composerApi(botId)`. Focus moves only because the user asked for it.
//
// Two tabs share the reload copy. A tab writes only the drafts it changed, the newer `savedAt`
// wins for each key, and a tab takes over what another tab wrote when the `storage` event
// says so. A draft whose bot or group is gone is dropped when the bot list loads or changes.

interface ComposerState {
  drafts: Record<string, string>;
  /** Long pastes kept as chips, in the order pasted (T47). */
  pastes: Record<string, PasteChip[]>;
  /** When each draft last changed, for the reload copy. */
  savedAt: Record<string, number>;
  /** Goes up each time something asks the box to take focus. */
  focusRequests: Record<string, number>;
  setDraft(botId: string, text: string): void;
  insert(botId: string, text: string): void;
  requestFocus(botId: string): void;
  /** Adds a chip. False when the draft already has the most chips. */
  addPaste(botId: string, text: string): boolean;
  updatePaste(botId: string, id: string, text: string): void;
  removePaste(botId: string, id: string): void;
  /** Replaces every chip, such as after a send (none) or a failed send (the ones it had). */
  setPastes(botId: string, pastes: PasteChip[]): void;
  /** Drops every draft whose key is not in `keys`: its bot or group no longer exists. */
  keepOnly(keys: ReadonlySet<string>): void;
}

const NO_PASTES: PasteChip[] = [];

type Held = Pick<ComposerState, "drafts" | "pastes" | "savedAt">;

function initial(): Held {
  const stored = readDrafts(Date.now());
  const drafts: Record<string, string> = {};
  const pastes: Record<string, PasteChip[]> = {};
  const savedAt: Record<string, number> = {};
  for (const [key, d] of Object.entries(stored)) {
    if (isSentMark(d)) continue;
    drafts[key] = d.text;
    if (d.pastes.length > 0) pastes[key] = d.pastes.map((text) => ({ id: pasteId(), text }));
    savedAt[key] = d.savedAt;
  }
  return { drafts, pastes, savedAt };
}

function without<T>(record: Record<string, T>, drop: readonly string[]): Record<string, T> {
  const out = { ...record };
  for (const key of drop) delete out[key];
  return out;
}

export const useComposerStore = create<ComposerState>()((set, get) => {
  const touch = (s: ComposerState, botId: string) => ({ ...s.savedAt, [botId]: Date.now() });
  const changePastes = (botId: string, fn: (list: PasteChip[]) => PasteChip[]) =>
    set((s) => ({
      pastes: { ...s.pastes, [botId]: fn(s.pastes[botId] ?? NO_PASTES) },
      savedAt: touch(s, botId),
    }));
  return {
    ...initial(),
    focusRequests: {},
    setDraft: (botId, text) =>
      set((s) => ({ drafts: { ...s.drafts, [botId]: text }, savedAt: touch(s, botId) })),
    insert: (botId, text) =>
      set((s) => {
        const current = s.drafts[botId] ?? "";
        const joined = current.length === 0 ? text : `${current.replace(/\s*$/, "")}\n\n${text}`;
        return { drafts: { ...s.drafts, [botId]: joined }, savedAt: touch(s, botId) };
      }),
    requestFocus: (botId) =>
      set((s) => ({
        focusRequests: { ...s.focusRequests, [botId]: (s.focusRequests[botId] ?? 0) + 1 },
      })),
    addPaste: (botId, text) => {
      if ((get().pastes[botId] ?? NO_PASTES).length >= MAX_PASTES) return false;
      changePastes(botId, (list) => [...list, { id: pasteId(), text }]);
      return true;
    },
    updatePaste: (botId, id, text) =>
      changePastes(botId, (list) => list.map((p) => (p.id === id ? { ...p, text } : p))),
    removePaste: (botId, id) => changePastes(botId, (list) => list.filter((p) => p.id !== id)),
    setPastes: (botId, pastes) => changePastes(botId, () => pastes),
    keepOnly: (keys) => {
      const s = get();
      const gone = draftKeys(s).filter((key) => !keys.has(key));
      if (gone.length === 0) return;
      set({
        drafts: without(s.drafts, gone),
        pastes: without(s.pastes, gone),
        savedAt: without(s.savedAt, gone),
      });
    },
  };
});

function draftKeys(s: Pick<ComposerState, "drafts" | "pastes">): string[] {
  return [...new Set([...Object.keys(s.drafts), ...Object.keys(s.pastes)])];
}

/** The drafts as the reload copy keeps them: all of them, or only the ones named. */
export function storedDrafts(s: Held, keys: Iterable<string> = draftKeys(s)): StoredDrafts {
  const out: StoredDrafts = {};
  for (const key of keys) {
    out[key] = {
      text: s.drafts[key] ?? "",
      pastes: (s.pastes[key] ?? NO_PASTES).map((p) => p.text),
      savedAt: s.savedAt[key] ?? Date.now(),
    };
  }
  return out;
}

/** How long typing may pause before the reload copy is written. */
const WRITE_DELAY_MS = 250;
let pendingWrite: ReturnType<typeof setTimeout> | null = null;
/** The drafts this page changed since it last wrote. Only these are written. */
const dirty = new Set<string>();
/** True while a change comes from another tab, so it is not written back. */
let adopting = false;

/**
 * Writes the reload copy now, if this page changed a draft. Runs on its own a moment after
 * each change and as the page goes. Only the changed drafts go in; the rest of the copy stays
 * as another tab left it. A draft that is now empty is written as an empty entry with its
 * time, so a tab that still holds the old words does not write them back.
 */
export function flushDrafts(): void {
  if (pendingWrite !== null) clearTimeout(pendingWrite);
  pendingWrite = null;
  if (dirty.size === 0) return;
  const now = Date.now();
  const changed = storedDrafts(useComposerStore.getState(), dirty);
  dirty.clear();
  writeDrafts(mergeDrafts(readDrafts(now), changed), now);
}

/**
 * Takes over what another tab wrote: for each key, the stored entry replaces this page's
 * draft when it is newer. A newer empty entry clears the draft, since it was sent there.
 */
export function adoptDrafts(stored: StoredDrafts): void {
  const s = useComposerStore.getState();
  const next: Held = {
    drafts: { ...s.drafts },
    pastes: { ...s.pastes },
    savedAt: { ...s.savedAt },
  };
  let changed = false;
  for (const [key, d] of Object.entries(stored)) {
    const held = key in s.drafts || key in s.pastes;
    if (d.savedAt <= (s.savedAt[key] ?? 0) || (!held && isSentMark(d))) continue;
    next.drafts[key] = d.text;
    next.pastes[key] =
      d.pastes.length > 0 ? d.pastes.map((text) => ({ id: pasteId(), text })) : NO_PASTES;
    next.savedAt[key] = d.savedAt;
    dirty.delete(key);
    changed = true;
  }
  if (!changed) return;
  adopting = true;
  try {
    useComposerStore.setState(next);
  } finally {
    adopting = false;
  }
}

useComposerStore.subscribe((s, prev) => {
  if (adopting || (s.drafts === prev.drafts && s.pastes === prev.pastes)) return;
  for (const key of new Set([...draftKeys(s), ...draftKeys(prev)])) {
    if (s.drafts[key] !== prev.drafts[key] || s.pastes[key] !== prev.pastes[key]) dirty.add(key);
  }
  if (dirty.size === 0) return;
  if (pendingWrite !== null) clearTimeout(pendingWrite);
  pendingWrite = setTimeout(flushDrafts, WRITE_DELAY_MS);
});

/** The draft keys that still have a chat: each bot's id and each group's chat key. */
export function liveDraftKeys(
  bots: Record<string, unknown>,
  groups: Record<string, unknown>,
): Set<string> {
  return new Set([...Object.keys(bots), ...Object.keys(groups).map(groupChatKey)]);
}

// When the bot list loads, and when a bot or group is deleted, their drafts go too.
useAppStore.subscribe((s, prev) => {
  if (!s.ready || (prev.ready && s.bots === prev.bots && s.groups === prev.groups)) return;
  useComposerStore.getState().keepOnly(liveDraftKeys(s.bots, s.groups));
});

if (
  typeof window !== "undefined" &&
  typeof document !== "undefined" &&
  typeof window.addEventListener === "function"
) {
  window.addEventListener("pagehide", flushDrafts);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushDrafts();
  });
  // Another tab wrote the copy.
  window.addEventListener("storage", (event) => {
    if (event.key === DRAFTS_KEY) adoptDrafts(readDrafts(Date.now()));
  });
}

/** The draft's chips. A stable empty list when there are none. */
export function usePastes(botId: string): PasteChip[] {
  return useComposerStore((s) => s.pastes[botId] ?? NO_PASTES);
}

export interface ComposerApi {
  /** Adds text to the draft, after what is there. */
  insert(text: string): void;
  /** Moves focus to the message box. Only call it from a user's action. */
  focus(): void;
}

export function composerApi(botId: string): ComposerApi {
  const store = useComposerStore.getState();
  return {
    insert: (text) => store.insert(botId, text),
    focus: () => store.requestFocus(botId),
  };
}

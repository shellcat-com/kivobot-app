import { create } from "zustand";

// Undo for quick actions (master plan 4.19, DESIGN.md principle 4): unpin, hide, snooze, and
// pause each leave a notice with Undo for five seconds. mod+Z runs the newest one while its
// notice shows. The notice (UndoNotice) removes the entry when it leaves.

export interface UndoEntry {
  id: number;
  text: string;
  /** Puts back exactly what the action changed. */
  undo: () => Promise<unknown>;
}

interface UndoState {
  entries: UndoEntry[];
  push(text: string, undo: () => Promise<unknown>): number;
  dismiss(id: number): void;
}

let nextId = 0;

export const useUndo = create<UndoState>()((set) => ({
  entries: [],
  push: (text, undo) => {
    const id = ++nextId;
    // One notice at a time: a newer action replaces the older notice and its Undo.
    set({ entries: [{ id, text, undo }] });
    return id;
  },
  dismiss: (id) => set((s) => ({ entries: s.entries.filter((e) => e.id !== id) })),
}));

/** The newest entry that can still be undone, or null. */
export function latestUndo(entries: UndoEntry[]): UndoEntry | null {
  return entries[entries.length - 1] ?? null;
}

/**
 * Runs the newest Undo, if one is still open. Returns whether one ran. The notice goes away
 * first, so a second mod+Z cannot run it twice.
 */
export function runLatestUndo(onError?: (error: unknown) => void): boolean {
  const entry = latestUndo(useUndo.getState().entries);
  if (!entry) return false;
  useUndo.getState().dismiss(entry.id);
  entry.undo().catch((e: unknown) => onError?.(e));
  return true;
}

/** True when a key press should stay with the field it was typed in, such as Undo in text. */
export function isTextTarget(target: EventTarget | null): boolean {
  if (typeof HTMLElement === "undefined" || !(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  if (tag === "TEXTAREA" || tag === "SELECT") return true;
  if (tag !== "INPUT") return false;
  const type = (target as HTMLInputElement).type;
  return !["button", "checkbox", "radio", "range", "submit", "reset", "color"].includes(type);
}

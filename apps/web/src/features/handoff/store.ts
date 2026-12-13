import { create } from "zustand";
import { menusDialogOpen, restoreFocus, rowElement, useMenusUi } from "../menus/ui";

// The hand-off dialog's state. Anything can open it: the bot menu, the chat header (the
// palette and mod+Shift+H), and "Hand off from here…" on a message.

/** How long a message quote in the note may be. */
export const QUOTE_CHARS = 280;

interface HandOffUi {
  fromBotId: string | null;
  /** The note the dialog starts with. "Hand off from here…" puts a quote of the message here. */
  initialNote: string;
  /** Goes up on each open, so the dialog starts fresh even for the same bot. */
  openCount: number;
  /** What had focus when the dialog opened. */
  returnTo: HTMLElement | null;
  open(fromBotId: string, initialNote?: string): void;
  close(): void;
}

export const useHandOff = create<HandOffUi>()((set) => ({
  fromBotId: null,
  initialNote: "",
  openCount: 0,
  returnTo: null,
  open: (fromBotId, initialNote = "") =>
    set((s) => ({
      fromBotId,
      initialNote,
      openCount: s.openCount + 1,
      returnTo:
        typeof document !== "undefined" && document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null,
    })),
  close: () =>
    set((s) => {
      // Focus goes back where the dialog was opened from, else to the bot's row.
      const back = s.returnTo;
      const botId = s.fromBotId;
      restoreFocus(() => (back?.isConnected ? back : botId ? rowElement(botId) : null));
      return { fromBotId: null, initialNote: "", returnTo: null };
    }),
}));

export function openHandOff(fromBotId: string, initialNote?: string): void {
  useHandOff.getState().open(fromBotId, initialNote);
}

/**
 * True while the hand-off dialog or one of the bot menu's own dialogs is open. The shell's
 * `anyDialogOpen` does not know these, so this feature's shortcuts ask here too.
 */
export function ownDialogOpen(): boolean {
  return useHandOff.getState().fromBotId !== null || menusDialogOpen(useMenusUi.getState());
}

/**
 * Lets one piece of work run at a time. A call made while an earlier one is still going does
 * nothing and returns false, so a second Enter cannot send a hand-off twice.
 */
export function oneAtATime(): (work: () => Promise<void>) => Promise<boolean> {
  let going = false;
  return async (work) => {
    if (going) return false;
    going = true;
    try {
      await work();
    } finally {
      going = false;
    }
    return true;
  };
}

/**
 * A short quote of a message for the note: "> " before each line, cut to QUOTE_CHARS, and an
 * empty line after it for the user's own words.
 */
export function quoteForNote(text: string, max = QUOTE_CHARS): string {
  const clean = text.trim().replace(/\n{3,}/g, "\n\n");
  const cut = clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
  return `${cut
    .split("\n")
    .map((line) => (line.length > 0 ? `> ${line}` : ">"))
    .join("\n")}\n\n`;
}

import { create } from "zustand";

// Which of the menu's own overlays is open. They render in the feature's own root (host.tsx).
// `anchor` is the roster row the action came from, so the snooze popover sits next to it.

export type SheetPage = "main" | "snooze" | "copy";

interface MenusUi {
  /** Below 840 px the bot menu is a bottom sheet. */
  sheetBotId: string | null;
  sheetPage: SheetPage;
  renameBotId: string | null;
  avatarBotId: string | null;
  customSnoozeBotId: string | null;
  anchor: HTMLElement | null;
  openSheet(botId: string): void;
  setSheetPage(page: SheetPage): void;
  closeSheet(): void;
  openRename(botId: string): void;
  openAvatar(botId: string): void;
  openCustomSnooze(botId: string, anchor: HTMLElement | null): void;
  closeDialogs(): void;
}

export const useMenusUi = create<MenusUi>()((set) => ({
  sheetBotId: null,
  sheetPage: "main",
  renameBotId: null,
  avatarBotId: null,
  customSnoozeBotId: null,
  anchor: null,
  openSheet: (sheetBotId) => set({ sheetBotId, sheetPage: "main" }),
  setSheetPage: (sheetPage) => set({ sheetPage }),
  closeSheet: () => set({ sheetBotId: null, sheetPage: "main" }),
  openRename: (renameBotId) => set({ renameBotId }),
  openAvatar: (avatarBotId) => set({ avatarBotId }),
  openCustomSnooze: (customSnoozeBotId, anchor) => set({ customSnoozeBotId, anchor }),
  closeDialogs: () =>
    set((s) => {
      const botId = s.renameBotId ?? s.avatarBotId ?? s.customSnoozeBotId;
      if (botId) restoreFocus(() => rowElement(botId));
      return { renameBotId: null, avatarBotId: null, customSnoozeBotId: null, anchor: null };
    }),
}));

export const menusUi = () => useMenusUi.getState();

/** True while the sheet, Rename, Change avatar, or the custom snooze picker is open. */
export function menusDialogOpen(
  s: Pick<MenusUi, "sheetBotId" | "renameBotId" | "avatarBotId" | "customSnoozeBotId">,
): boolean {
  return (
    s.sheetBotId !== null ||
    s.renameBotId !== null ||
    s.avatarBotId !== null ||
    s.customSnoozeBotId !== null
  );
}

/** The roster row of a bot, wherever it sits now. */
export function rowElement(botId: string): HTMLElement | null {
  if (typeof document === "undefined") return null;
  return document.querySelector<HTMLElement>(
    `nav [data-bot-id="${CSS.escape(botId)}"]:is([data-testid="roster-row"], [data-testid="primary-bot"])`,
  );
}

/**
 * Puts focus back on a bot's row after its menu closes. The row may have moved to another
 * group (Pin, Hide), so it is found again on the next frame. A dialog that opened from the
 * menu meanwhile keeps the focus: it gives it back to the row when it closes.
 */
export function focusRow(botId: string): void {
  if (typeof requestAnimationFrame === "undefined") return;
  requestAnimationFrame(() => {
    if (document.activeElement?.closest('[role="dialog"], [role="alertdialog"]')) return;
    rowElement(botId)?.focus({ preventScroll: false });
  });
}

/**
 * After a dialog closes: if focus fell to the page body (the dialog's own return target was
 * gone, or it was opened from a menu that closed), put it on `target` instead.
 */
export function restoreFocus(target: () => HTMLElement | null): void {
  if (typeof requestAnimationFrame === "undefined") return;
  requestAnimationFrame(() =>
    setTimeout(() => {
      const active = document.activeElement;
      if (active === null || active === document.body) target()?.focus();
    }, 0),
  );
}

import { create } from "zustand";
import {
  isSidebarWidth,
  readSidebarCollapsed,
  readSidebarWidth,
  SIDEBAR_DEFAULT,
  writeSidebarCollapsed,
  writeSidebarWidth,
} from "./sidebarPrefs";

// What the shell shows: the open bot, the open dialogs, and the panes. This is view state
// only. Nothing here goes to the daemon. Other features open shell dialogs through `shell`.

export type NarrowView = "roster" | "chat";
export type PaletteMode = "commands" | "search";

export interface ShellState {
  selectedBotId: string | null;
  /**
   * The open group chat (M2, T41). While it is set the chat column shows the group, and
   * `selectedBotId` keeps the bot that was open before, for Back and the details panel.
   */
  selectedGroupId: string | null;
  /** Below 840 px: the roster is home, and opening a bot pushes its chat. */
  narrowView: NarrowView;
  panelOpen: boolean;
  /** The part of the details panel to show first, such as "runsOn". The panel (T13) reads it. */
  panelSection: string | null;
  boardOpen: boolean;
  paletteOpen: boolean;
  /** What the palette shows: commands, or the search across chats (T38). */
  paletteMode: PaletteMode;
  /** The text the search starts with, such as what was typed as a command. */
  paletteSearchText: string;
  shortcutsOpen: boolean;
  settingsOpen: boolean;
  settingsSection: string;
  createBotOpen: boolean;
  deleteBotId: string | null;
  /** The roster is folded to the slim rail of avatars (T32). Remembered per device. */
  sidebarCollapsed: boolean;
  /** The full roster's width in px, as the user set it (T48). Remembered per device. */
  sidebarWidth: number;
  /** Short notices from the shell itself, shown at the bottom. */
  notices: Array<{ id: number; text: string }>;
  /** The provider whose sign-in terminal is open. */
  signInConnectionId: string | null;
}

interface ShellActions {
  /** Opens a bot's chat. On a phone this pushes the chat over the roster. */
  openBot(id: string): void;
  /** Opens a group chat (T41). On a phone this pushes the chat over the roster. */
  openGroup(id: string): void;
  /** The open group is gone: back to the bot that was open. */
  closeGroup(): void;
  /** Back from a pushed chat to the roster. */
  back(): void;
  /** Keeps the selection valid when bots come and go: else the first of `preferred`. */
  selectIfMissing(ids: string[], preferred?: string[]): void;
  setPanel(open: boolean): void;
  /** Opens the details panel at one part, such as "runsOn". */
  openPanel(section?: string): void;
  togglePanel(): void;
  setBoard(open: boolean): void;
  toggleBoard(): void;
  /** Opens or closes the palette, at its commands. */
  setPalette(open: boolean): void;
  /** Opens the palette at the search across chats, with `text` typed in. */
  openSearch(text?: string): void;
  /** Back from the search to the commands, keeping what was typed. */
  backToCommands(text?: string): void;
  setShortcuts(open: boolean): void;
  openSettings(section?: string): void;
  setSettingsSection(section: string): void;
  closeSettings(): void;
  setCreateBot(open: boolean): void;
  openDeleteBot(id: string): void;
  closeDeleteBot(): void;
  setSidebarCollapsed(collapsed: boolean): void;
  toggleSidebar(): void;
  /** Sets and remembers the roster's width. A width outside 240 to 420 px is ignored. */
  setSidebarWidth(width: number): void;
  notify(text: string): void;
  dismissNotice(id: number): void;
  openSignIn(connectionId: string): void;
  closeSignIn(): void;
}

export const initialShell: ShellState = {
  selectedBotId: null,
  selectedGroupId: null,
  narrowView: "roster",
  panelOpen: false,
  panelSection: null,
  boardOpen: false,
  paletteOpen: false,
  paletteMode: "commands",
  paletteSearchText: "",
  shortcutsOpen: false,
  settingsOpen: false,
  settingsSection: "general",
  createBotOpen: false,
  deleteBotId: null,
  sidebarCollapsed: false,
  sidebarWidth: SIDEBAR_DEFAULT,
  notices: [],
  signInConnectionId: null,
};

let noticeId = 0;

export const useShell = create<ShellState & ShellActions>()((set, get) => ({
  ...initialShell,
  sidebarCollapsed: readSidebarCollapsed(),
  sidebarWidth: readSidebarWidth(),
  openBot: (id) =>
    set({ selectedBotId: id, selectedGroupId: null, narrowView: "chat", boardOpen: false }),
  openGroup: (id) =>
    set({ selectedGroupId: id, narrowView: "chat", boardOpen: false, panelOpen: false }),
  closeGroup: () => set({ selectedGroupId: null, narrowView: "roster" }),
  back: () => set({ narrowView: "roster", panelOpen: false }),
  selectIfMissing: (ids, preferred) => {
    const { selectedBotId } = get();
    if (selectedBotId !== null && ids.includes(selectedBotId)) return;
    const next = preferred?.[0] ?? ids[0] ?? null;
    // The open bot is gone. Go back to the roster, so a phone never lands in another bot's chat.
    set({ selectedBotId: next, narrowView: "roster", panelOpen: false, panelSection: null });
  },
  setPanel: (panelOpen) => set({ panelOpen, ...(panelOpen ? {} : { panelSection: null }) }),
  openPanel: (section) => set({ panelOpen: true, panelSection: section ?? null }),
  togglePanel: () => set((s) => ({ panelOpen: !s.panelOpen })),
  setBoard: (boardOpen) => set({ boardOpen }),
  toggleBoard: () => set((s) => ({ boardOpen: !s.boardOpen })),
  setPalette: (paletteOpen) => set({ paletteOpen, paletteMode: "commands", paletteSearchText: "" }),
  openSearch: (text) =>
    set({ paletteOpen: true, paletteMode: "search", paletteSearchText: text ?? "" }),
  backToCommands: (text) => set({ paletteMode: "commands", paletteSearchText: text ?? "" }),
  setShortcuts: (shortcutsOpen) => set({ shortcutsOpen }),
  openSettings: (section) =>
    set((s) => ({ settingsOpen: true, settingsSection: section ?? s.settingsSection })),
  setSettingsSection: (settingsSection) => set({ settingsSection }),
  closeSettings: () => set({ settingsOpen: false }),
  setCreateBot: (createBotOpen) => set({ createBotOpen }),
  openDeleteBot: (deleteBotId) => set({ deleteBotId }),
  closeDeleteBot: () => set({ deleteBotId: null }),
  setSidebarCollapsed: (sidebarCollapsed) => {
    writeSidebarCollapsed(sidebarCollapsed);
    set({ sidebarCollapsed });
  },
  toggleSidebar: () => get().setSidebarCollapsed(!get().sidebarCollapsed),
  setSidebarWidth: (sidebarWidth) => {
    if (!isSidebarWidth(sidebarWidth)) return;
    writeSidebarWidth(sidebarWidth);
    set({ sidebarWidth });
  },
  notify: (text) => set((s) => ({ notices: [...s.notices, { id: ++noticeId, text }] })),
  dismissNotice: (id) => set((s) => ({ notices: s.notices.filter((n) => n.id !== id) })),
  openSignIn: (signInConnectionId) => set({ signInConnectionId }),
  closeSignIn: () => set({ signInConnectionId: null }),
}));

/** True while one of the shell's dialogs is open. Shortcuts wait until it closes. */
export function anyDialogOpen(s: ShellState): boolean {
  return (
    s.paletteOpen ||
    s.shortcutsOpen ||
    s.settingsOpen ||
    s.createBotOpen ||
    s.deleteBotId !== null ||
    s.signInConnectionId !== null
  );
}

/** The shell's actions, for other features: `shell().openSettings("providers")`. */
export const shell = () => useShell.getState();

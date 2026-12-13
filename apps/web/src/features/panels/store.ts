import type { Bot, Settings } from "@kivobot/contracts";
import { type ComponentType, useSyncExternalStore } from "react";
import { create } from "zustand";
import type { RoutineDraft } from "./routines/RoutineEditor";

// View state for the details panel, and the places later features fill.

export const PANEL_TABS = ["details", "activity", "routines", "memory"] as const;
/** Tabs a later feature adds with `registerPanelTab`: "screen" for T42. */
export const EXTRA_TABS = ["screen"] as const;
export type ExtraTab = (typeof EXTRA_TABS)[number];
export type PanelTab = (typeof PANEL_TABS)[number] | ExtraTab;

/** Text the user typed and has not saved. `base` is the saved text the edit began from. */
export interface Draft {
  value: string;
  base: string;
}

/** The routine editor left open for a bot. `routineId` is null for a new routine. */
export interface RoutineEdit {
  routineId: string | null;
  /** Null until the user changes a field. */
  draft: RoutineDraft | null;
}

interface PanelState {
  tab: PanelTab;
  /** Unsaved text by `draftKey`. It outlives a tab change, a closed panel, and a bot switch. */
  drafts: Record<string, Draft>;
  /** The open routine editor, by bot id. */
  routineEdits: Record<string, RoutineEdit>;
  /** "New routine" was asked for, and the Routines tab has not opened the editor yet. */
  pendingNewRoutine: boolean;
  setTab(tab: PanelTab): void;
  setDraft(key: string, draft: Draft | null): void;
  setRoutineEdit(botId: string, edit: RoutineEdit | null): void;
  askNewRoutine(): void;
  /** True once, for the tab that opens the editor. */
  takeNewRoutine(): boolean;
}

/** The key of a draft: one per bot and field. The shared memory file uses `SHARED`. */
export function draftKey(botId: string, field: string): string {
  return `${botId}:${field}`;
}
export const SHARED = "shared";

function without<T>(map: Record<string, T>, key: string): Record<string, T> {
  const { [key]: _gone, ...rest } = map;
  return rest;
}

export const usePanel = create<PanelState>()((set, get) => ({
  tab: "details",
  drafts: {},
  routineEdits: {},
  pendingNewRoutine: false,
  setTab: (tab) => set({ tab }),
  setDraft: (key, draft) =>
    set((s) => ({ drafts: draft ? { ...s.drafts, [key]: draft } : without(s.drafts, key) })),
  setRoutineEdit: (botId, edit) =>
    set((s) => ({
      routineEdits: edit ? { ...s.routineEdits, [botId]: edit } : without(s.routineEdits, botId),
    })),
  askNewRoutine: () => set({ tab: "routines", pendingNewRoutine: true }),
  takeNewRoutine: () => {
    if (!get().pendingNewRoutine) return false;
    set({ pendingNewRoutine: false });
    return true;
  },
}));

/** The tab a shell section opens, such as "runsOn" from the chat's Switch provider. */
export function tabForSection(section: string | null): PanelTab | null {
  if (section === null) return null;
  if ((PANEL_TABS as readonly string[]).includes(section)) return section as PanelTab;
  if ((EXTRA_TABS as readonly string[]).includes(section)) return section as PanelTab;
  return "details";
}

// ---- Details slots ----
//
// Places in the Details tab that later tasks fill from their own register.ts:
//
//   import { registerDetailsSlot } from "../panels";
//   registerDetailsSlot("apps", BotAppsList);
//
// "apps" is for T22, "sharedWith" for T24, "helpers" for T26, "history" for T38, "skills"
// for T43. An empty slot renders nothing.

export const DETAILS_SLOTS = ["apps", "sharedWith", "helpers", "history", "skills"] as const;
export type DetailsSlotName = (typeof DETAILS_SLOTS)[number];
export type DetailsSlotProps = { bot: Bot; readOnly: boolean };

// A plain store, so a slot shows in a static render too (as in tests).
let slots: Partial<Record<DetailsSlotName, ComponentType<DetailsSlotProps>>> = {};
const slotListeners = new Set<() => void>();
const subscribeSlots = (listener: () => void) => {
  slotListeners.add(listener);
  return () => slotListeners.delete(listener);
};

export function registerDetailsSlot(
  name: DetailsSlotName,
  component: ComponentType<DetailsSlotProps>,
): void {
  slots = { ...slots, [name]: component };
  for (const listener of slotListeners) listener();
}

export function useDetailsSlot(name: DetailsSlotName): ComponentType<DetailsSlotProps> | undefined {
  const read = () => slots[name];
  return useSyncExternalStore(subscribeSlots, read, read);
}

/** For tests. */
export function clearDetailsSlots(): void {
  slots = {};
  for (const listener of slotListeners) listener();
}

// ---- Show in chat ----
//
// A step in the Activity tab links to its item in the chat. The chat (T08) has no way yet to
// bring one item into view, so the link shows only once a handler is registered here.

export type ShowInChat = (botId: string, itemId: string) => void;

const useShowInChatStore = create<{ handler: ShowInChat | null }>()(() => ({ handler: null }));

export function registerShowInChat(handler: ShowInChat | null): void {
  useShowInChatStore.setState({ handler });
}

export function useShowInChat(): ShowInChat | null {
  return useShowInChatStore((s) => s.handler);
}

// ---- Extra tabs ----
//
// A tab after the four of T13, which a later feature fills from its own register.ts:
//
//   registerPanelTab("screen", { label: () => t("screen.tab"), component: ScreenTab,
//     visible: (bot, settings) => settings?.screen === true });
//
// A tab that is not registered, or not visible for this bot, is not shown.

export interface PanelTabEntry {
  label: () => string;
  component: ComponentType<{ bot: Bot }>;
  /** Whether the tab shows for this bot with these settings. Default: always. */
  visible?: (bot: Bot, settings: Settings | null) => boolean;
}

let extraTabs: Partial<Record<ExtraTab, PanelTabEntry>> = {};
const tabListeners = new Set<() => void>();
const subscribeTabs = (listener: () => void) => {
  tabListeners.add(listener);
  return () => tabListeners.delete(listener);
};

export function registerPanelTab(name: ExtraTab, entry: PanelTabEntry): void {
  extraTabs = { ...extraTabs, [name]: entry };
  for (const listener of tabListeners) listener();
}

/** The registered extra tabs, in `EXTRA_TABS` order. */
export function usePanelTabs(): Partial<Record<ExtraTab, PanelTabEntry>> {
  const read = () => extraTabs;
  return useSyncExternalStore(subscribeTabs, read, read);
}

/** For tests. */
export function clearPanelTabs(): void {
  extraTabs = {};
  for (const listener of tabListeners) listener();
}

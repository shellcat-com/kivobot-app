import type { Bot } from "@kivobot/contracts";
import type { ComponentType, ReactNode } from "react";
import { create } from "zustand";
import type { ChatViewProps } from "../chat";
import type { WidthClass } from "./layout";

// Slots: places in the shell that later features fill without editing this folder.
// A feature registers from its own `register.ts` (see `loadFeatures.ts`):
//
//   import { registerSlot } from "../shell";
//   registerSlot("board", TeamBoard);
//
// An empty slot renders nothing, except `chat`, which is `ChatView` from features/chat
// unless something replaces it.

export interface ShellSlots {
  /** Replaces the chat column. Without it the shell renders `ChatView` from features/chat. */
  chat: ComponentType<ChatViewProps>;
  /** The details panel (T13). `layout` says whether it sits beside, over, or below. */
  panel: ComponentType<{ botId: string; layout: WidthClass; onClose: () => void }>;
  /** The team board over the chat area (T18), opened with mod+B. */
  board: ComponentType<{ onClose: () => void; onOpenBot: (botId: string) => void }>;
  /** The Apps button in the sidebar footer, the slim rail (T32), and the bottom bar (T22). */
  appsButton: ComponentType<{ variant: "sidebar" | "bottomBar" | "rail" }>;
  /** The Snoozed group at the end of the roster (T24). Snoozed bots leave the other sections. */
  snoozedGroup: ComponentType<{ bots: Bot[] }>;
  /** Wraps a roster row to give it the bot menu (T24). Must render `children`. */
  botMenu: ComponentType<{ bot: Bot; children: ReactNode }>;
  /** A small mark at the right of a roster row's name, such as Paused (T24). */
  rosterRowMark: ComponentType<{ bot: Bot }>;
  /** A small mark in the roster's header, beside the search button, such as Paused (T18). */
  rosterHeaderMark: ComponentType;
  /**
   * The palette's search across chats (T38), shown in place of the commands. `initialText`
   * is what to search for first; `onBack` returns to the commands with the text typed.
   */
  paletteSearch: ComponentType<{
    initialText: string;
    onBack: (text: string) => void;
    onClose: () => void;
  }>;
  /**
   * The Groups section of the roster (T41), after Bots. `selectedId` is the open group, or
   * null when the selection is not shown.
   */
  rosterGroups: ComponentType<{ selectedId: string | null; dimmed: boolean; now: number }>;
  /** The groups in the slim rail (T41), after the bots. */
  railGroups: ComponentType<{ selectedId: string | null; dimmed: boolean; now: number }>;
  /** A group chat in the chat column (T41). `showBack` on a phone. */
  groupChat: ComponentType<{ groupId: string; showBack: boolean }>;
  /** The template gallery (T17), opened from "Start from a template" in the create dialog. */
  templateGallery: ComponentType<{
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onCreated: (botId: string) => void;
  }>;
}

export type SlotName = keyof ShellSlots;

const useSlots = create<Partial<ShellSlots>>()(() => ({}));

export function registerSlot<K extends SlotName>(name: K, component: ShellSlots[K]): void {
  useSlots.setState({ [name]: component } as Partial<ShellSlots>);
}

/** For tests. */
export function clearSlots(): void {
  useSlots.setState(
    Object.fromEntries(Object.keys(useSlots.getState()).map((k) => [k, undefined])),
  );
}

export function useSlot<K extends SlotName>(name: K): ShellSlots[K] | undefined {
  return useSlots((s) => s[name]) as ShellSlots[K] | undefined;
}

export function getSlot<K extends SlotName>(name: K): ShellSlots[K] | undefined {
  return useSlots.getState()[name] as ShellSlots[K] | undefined;
}

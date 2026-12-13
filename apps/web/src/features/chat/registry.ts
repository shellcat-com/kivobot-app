import type {
  Bot,
  BotMessageItem,
  Item,
  ItemKind,
  NoteKind,
  UserMessageItem,
} from "@kivobot/contracts";
import { type ComponentType, useSyncExternalStore } from "react";
import type { ComposerApi } from "./composer/store";

// Registries that let later tasks extend the chat without editing this folder:
// - a renderer for an item kind (T26 draws `helper` items),
// - a renderer for a note kind (T22 `app_connect`, T24 hand-off notes, T26 `helper_unavailable`),
// - actions on the message actions bar (T24 Quote in reply, Hand off from here, Retry;
//   T26 Check with another model),
// - add-ons under the last reply of a run (T52 Sources).
// Register at module load, from the feature's index.ts. A later registration replaces an
// earlier one for the same key, and the chat redraws.

/** What every renderer gets besides its item. */
export interface ChatRenderContext {
  botId: string;
  bot: Bot | null;
  /** Drawn outside the main chat, as in a helper's work. Cards show one line, not buttons. */
  nested?: boolean;
}

export interface ItemRendererProps<K extends ItemKind = ItemKind> {
  item: Extract<Item, { kind: K }>;
  context: ChatRenderContext;
}

export type ItemRenderer<K extends ItemKind = ItemKind> = ComponentType<ItemRendererProps<K>>;
export type NoteRenderer = ComponentType<ItemRendererProps<"note">>;

export type MessageItem = UserMessageItem | BotMessageItem;

export interface MessageActionProps {
  item: MessageItem;
  context: ChatRenderContext;
  /** The message box of this chat: put text in it, or move focus to it. */
  composer: ComposerApi;
}

export interface MessageAction {
  /** A stable name, such as "copy" or "quote". */
  id: string;
  /** Lower comes first. Copy is 0. */
  order?: number;
  /** Which messages show the action. Every message when left out. */
  appliesTo?: (item: MessageItem) => boolean;
  /** Draws the button. Use `MessageActionButton` for the shared look. */
  Component: ComponentType<MessageActionProps>;
}

export interface MessageAddOnProps {
  item: BotMessageItem;
  context: ChatRenderContext;
}

/**
 * A row drawn under the last reply of a run, once it has finished streaming, in the main chat
 * (T52: Sources). Draws nothing when it has nothing to show.
 */
export interface MessageAddOn {
  /** A stable name, such as "sources". */
  id: string;
  /** Lower comes first. */
  order?: number;
  Component: ComponentType<MessageAddOnProps>;
}

const itemRenderers = new Map<ItemKind, ItemRenderer>();
const noteRenderers = new Map<NoteKind, NoteRenderer>();
const messageActions = new Map<string, MessageAction>();
const messageAddOns = new Map<string, MessageAddOn>();
const listeners = new Set<() => void>();
let version = 0;

function changed(): void {
  version++;
  for (const listener of listeners) listener();
}

export function registerItemRenderer<K extends ItemKind>(
  kind: K,
  renderer: ItemRenderer<K>,
): () => void {
  itemRenderers.set(kind, renderer as unknown as ItemRenderer);
  changed();
  return () => {
    if (itemRenderers.get(kind) === (renderer as unknown as ItemRenderer)) {
      itemRenderers.delete(kind);
      changed();
    }
  };
}

export function registerNoteRenderer(kind: NoteKind, renderer: NoteRenderer): () => void {
  noteRenderers.set(kind, renderer);
  changed();
  return () => {
    if (noteRenderers.get(kind) === renderer) {
      noteRenderers.delete(kind);
      changed();
    }
  };
}

export function registerMessageAction(action: MessageAction): () => void {
  messageActions.set(action.id, action);
  changed();
  return () => {
    if (messageActions.get(action.id) === action) {
      messageActions.delete(action.id);
      changed();
    }
  };
}

export function registerMessageAddOn(addOn: MessageAddOn): () => void {
  messageAddOns.set(addOn.id, addOn);
  changed();
  return () => {
    if (messageAddOns.get(addOn.id) === addOn) {
      messageAddOns.delete(addOn.id);
      changed();
    }
  };
}

export function itemRendererFor(kind: ItemKind): ItemRenderer | undefined {
  return itemRenderers.get(kind);
}

export function noteRendererFor(kind: NoteKind): NoteRenderer | undefined {
  return noteRenderers.get(kind);
}

export function messageActionsFor(item: MessageItem): MessageAction[] {
  return [...messageActions.values()]
    .filter((a) => a.appliesTo?.(item) ?? true)
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100) || a.id.localeCompare(b.id));
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Re-renders the caller when anything is registered. */
export function useRegistryVersion(): number {
  return useSyncExternalStore(
    subscribe,
    () => version,
    () => version,
  );
}

/** The registered message add-ons in order, redrawn when one is registered. */
export function useMessageAddOns(): MessageAddOn[] {
  useRegistryVersion();
  return [...messageAddOns.values()].sort(
    (a, b) => (a.order ?? 100) - (b.order ?? 100) || a.id.localeCompare(b.id),
  );
}

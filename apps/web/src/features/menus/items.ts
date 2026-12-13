import type { Bot } from "@kivobot/contracts";

// The bot menu's items (master plan 8.10): four groups, at most twelve items, one level of
// submenu. An item that does not apply is left out. Pure, so the rules are easy to test; the
// views map each id to its label, icon, and action.

export type ItemId =
  | "newConversation"
  | "pin"
  | "unpin"
  | "markUnread"
  | "markRead"
  | "pause"
  | "resume"
  | "handOff"
  | "rename"
  | "changeAvatar"
  | "details"
  | "hide"
  | "unhide"
  | "delete";

export type SubmenuId = "snooze" | "copy";

export type CopyId = "chat" | "lastAnswer" | "link" | "folder" | "id";
export const COPY_IDS: readonly CopyId[] = ["chat", "lastAnswer", "link", "folder", "id"];

export type MenuEntry = { kind: "item"; id: ItemId } | { kind: "submenu"; id: SubmenuId };

export interface MenuContext {
  /** The details panel is there to open. */
  hasPanel: boolean;
}

/** Printed at the right of an item. */
export const ITEM_SHORTCUTS: Partial<Record<ItemId, string>> = {
  handOff: "mod+shift+h",
  details: "mod+i",
};

const item = (id: ItemId): MenuEntry => ({ kind: "item", id });
const submenu = (id: SubmenuId): MenuEntry => ({ kind: "submenu", id });

export function menuGroups(bot: Bot, ctx: MenuContext): MenuEntry[][] {
  // The primary bot always sits at the top of the roster, so pinning or snoozing it would
  // change nothing the user can see.
  const first: MenuEntry[] = [item("newConversation")];
  if (!bot.isPrimary) first.push(item(bot.pinned ? "unpin" : "pin"));
  first.push(item(bot.status.unread > 0 ? "markRead" : "markUnread"));
  if (!bot.isPrimary) first.push(submenu("snooze"));
  first.push(item(bot.paused ? "resume" : "pause"));

  const second: MenuEntry[] = [
    item("handOff"),
    submenu("copy"),
    item("rename"),
    item("changeAvatar"),
  ];

  const third: MenuEntry[] = [];
  if (ctx.hasPanel) third.push(item("details"));
  third.push(item(bot.hidden ? "unhide" : "hide"));

  return [first, second, third, [item("delete")]];
}

/** How many items a menu shows, submenus counted once. */
export function itemCount(groups: MenuEntry[][]): number {
  return groups.reduce((n, g) => n + g.length, 0);
}

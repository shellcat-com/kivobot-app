import type { Bot, ExportPart } from "@kivobot/contracts";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { botLink } from "../handoff/link";
import { openHandOff } from "../handoff/store";
import { shell } from "../shell/store";
import { whenText } from "./format";
import type { CopyId, ItemId } from "./items";
import { menusUi, rowElement } from "./ui";
import { useUndo } from "./undo";
import { asUserWake, useWoken } from "./woken";

// What each menu item does. Every call goes to the daemon through `call`; the bot's new state
// comes back as a `bot.updated` event, so nothing here changes local state by hand.

function reason(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function reportFailure(e: unknown): void {
  shell().notify(t("menus.couldNotDo", { reason: reason(e) }));
}

/** Runs a change and reports a failure as a notice. */
async function attempt(work: () => Promise<unknown>): Promise<boolean> {
  try {
    await work();
    return true;
  } catch (e) {
    reportFailure(e);
    return false;
  }
}

export async function setPinned(bot: Bot, pinned: boolean): Promise<void> {
  const ok = await attempt(() => call("bots.update", { id: bot.id, pinned }));
  if (ok && !pinned) {
    useUndo
      .getState()
      .push(t("menus.done.unpinned", { name: bot.name }), () =>
        call("bots.update", { id: bot.id, pinned: true }),
      );
  }
}

export async function setHidden(bot: Bot, hidden: boolean): Promise<void> {
  const ok = await attempt(() => call("bots.update", { id: bot.id, hidden }));
  if (ok && hidden) {
    useUndo
      .getState()
      .push(t("menus.done.hidden", { name: bot.name }), () =>
        call("bots.update", { id: bot.id, hidden: false }),
      );
  }
}

/** Wakes a bot because the user asked. Such a wake gets no "Back from snooze" mark. */
export function wakeByUser(botId: string) {
  return asUserWake(botId, () => call("bots.wake", { id: botId }));
}

export async function snooze(bot: Bot, until: Date, now = new Date()): Promise<void> {
  const before = bot.snoozedUntil;
  useWoken.getState().clear(bot.id);
  const ok = await attempt(() => call("bots.snooze", { id: bot.id, until: until.toISOString() }));
  if (!ok) return;
  useUndo.getState().push(
    t("menus.done.snoozed", { name: bot.name, when: whenText(until, now) }),
    // Undo puts back the snooze there was before, or wakes the bot if there was none.
    () =>
      before !== null && Date.parse(before) > Date.now()
        ? call("bots.snooze", { id: bot.id, until: before })
        : wakeByUser(bot.id),
  );
}

export async function wake(bot: Bot): Promise<void> {
  await attempt(() => wakeByUser(bot.id));
}

export async function setPaused(bot: Bot, paused: boolean): Promise<void> {
  const ok = await attempt(() => call("bots.setPaused", { id: bot.id, paused }));
  if (ok && paused) {
    useUndo
      .getState()
      .push(t("menus.done.paused", { name: bot.name }), () =>
        call("bots.setPaused", { id: bot.id, paused: false }),
      );
  }
}

export async function newConversation(bot: Bot): Promise<void> {
  const ok = await attempt(() => call("bots.resetConversation", { id: bot.id }));
  if (ok) shell().notify(t("menus.done.reset", { name: bot.name }));
}

export async function markRead(bot: Bot, read: boolean): Promise<void> {
  await attempt(() => call("chat.markRead", { botId: bot.id, read }));
}

async function exported(bot: Bot, part: ExportPart): Promise<string> {
  const { markdown } = await call("chat.export", { botId: bot.id, part });
  return markdown;
}

/** The text each Copy item puts on the clipboard. Null when there is nothing to copy. */
export async function copyText(bot: Bot, id: CopyId): Promise<string | null> {
  switch (id) {
    case "chat":
      return exported(bot, "all");
    case "lastAnswer": {
      const text = (await exported(bot, "last_answer")).trim();
      return text.length > 0 ? text : null;
    }
    case "link":
      return botLink(bot.id);
    case "folder":
      return bot.workspacePath;
    case "id":
      return bot.id;
  }
}

export async function copy(bot: Bot, id: CopyId): Promise<void> {
  try {
    const text = await copyText(bot, id);
    if (text === null) {
      shell().notify(t("menus.noAnswer", { name: bot.name }));
      return;
    }
    await navigator.clipboard.writeText(text);
    shell().notify(t(`menus.copied.${id}`, { name: bot.name }));
  } catch (e) {
    shell().notify(t("menus.couldNotCopy", { reason: reason(e) }));
  }
}

/**
 * Runs a plain menu item. An item that opens a dialog waits until the menu has closed, then
 * puts focus on the bot's row before the dialog opens, so the dialog gives focus back to the
 * row when it closes.
 */
export function runItem(bot: Bot, id: ItemId): void {
  const later = (open: () => void) => {
    if (typeof requestAnimationFrame === "undefined") {
      open();
      return;
    }
    requestAnimationFrame(() =>
      setTimeout(() => {
        if (!document.activeElement?.closest('[role="dialog"]')) rowElement(bot.id)?.focus();
        open();
      }, 0),
    );
  };
  switch (id) {
    case "newConversation":
      void newConversation(bot);
      return;
    case "pin":
      void setPinned(bot, true);
      return;
    case "unpin":
      void setPinned(bot, false);
      return;
    case "markUnread":
      void markRead(bot, false);
      return;
    case "markRead":
      void markRead(bot, true);
      return;
    case "pause":
      void setPaused(bot, true);
      return;
    case "resume":
      void setPaused(bot, false);
      return;
    case "handOff":
      later(() => openHandOff(bot.id));
      return;
    case "rename":
      later(() => menusUi().openRename(bot.id));
      return;
    case "changeAvatar":
      later(() => menusUi().openAvatar(bot.id));
      return;
    case "details":
      shell().openBot(bot.id);
      shell().openPanel();
      return;
    case "hide":
      void setHidden(bot, true);
      return;
    case "unhide":
      void setHidden(bot, false);
      return;
    case "delete":
      later(() => shell().openDeleteBot(bot.id));
      return;
  }
}

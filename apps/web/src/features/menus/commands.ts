import type { Bot } from "@kivobot/contracts";
import { t } from "../../copy/en";
import type { PaletteCommand } from "../shell/commands";
import { copy, runItem, snooze, wake } from "./actions";
import { COPY_IDS, ITEM_SHORTCUTS, type ItemId, menuGroups } from "./items";
import { isSnoozedNow, itemLabel, snoozeChoices } from "./labels";
import { menusUi, rowElement } from "./ui";

/**
 * The bot menu's items as palette commands, for the open bot (DESIGN.md principle 3: every
 * action is also in the command palette). Items the shell or the hand-off feature already
 * list there (New conversation, Details, Delete, Hand off) are left out, so none shows twice.
 */
const SHOWN_ELSEWHERE: readonly ItemId[] = ["newConversation", "details", "delete", "handOff"];

export function menuCommands(bot: Bot, now: Date, hasPanel: boolean): PaletteCommand[] {
  const out: PaletteCommand[] = [];
  for (const entry of menuGroups(bot, { hasPanel }).flat()) {
    if (entry.kind === "item") {
      if (SHOWN_ELSEWHERE.includes(entry.id)) continue;
      const id = entry.id;
      out.push({
        id: `menus.${id}`,
        group: "actions",
        label: t("menus.palette.item", { item: itemLabel(id).replace(/…$/, ""), name: bot.name }),
        keywords: [itemLabel(id), bot.name],
        shortcut: ITEM_SHORTCUTS[id],
        needsDaemon: true,
        run: () => runItem(bot, id),
      });
    } else if (entry.id === "snooze") {
      for (const choice of snoozeChoices(now)) {
        out.push({
          id: `menus.snooze.${choice.id}`,
          group: "actions",
          label: t("menus.palette.snooze", {
            name: bot.name,
            preset: `${choice.label}, ${choice.when}`,
          }),
          keywords: [t("menus.item.snooze"), choice.label, bot.name],
          needsDaemon: true,
          run: () => void snooze(bot, choice.at, now),
        });
      }
      out.push({
        id: "menus.snooze.custom",
        group: "actions",
        label: t("menus.palette.snooze", {
          name: bot.name,
          preset: t("menus.snooze.custom").replace(/…$/, ""),
        }),
        keywords: [t("menus.item.snooze"), bot.name],
        needsDaemon: true,
        run: () => menusUi().openCustomSnooze(bot.id, rowElement(bot.id)),
      });
      if (isSnoozedNow(bot, now.getTime())) {
        out.push({
          id: "menus.snooze.wake",
          group: "actions",
          label: t("menus.palette.item", { item: t("menus.snooze.wake"), name: bot.name }),
          keywords: [t("menus.item.snooze"), bot.name],
          needsDaemon: true,
          run: () => void wake(bot),
        });
      }
    } else {
      for (const id of COPY_IDS) {
        out.push({
          id: `menus.copy.${id}`,
          group: "actions",
          label: t("menus.palette.copy", { item: t(`menus.copyItem.${id}`), name: bot.name }),
          keywords: [t("menus.item.copy"), bot.name],
          needsDaemon: id === "chat" || id === "lastAnswer",
          run: () => void copy(bot, id),
        });
      }
    }
  }
  return out;
}

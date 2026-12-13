import { t } from "../../copy/en";
import { useAppStore } from "../../hooks";
import { registerNoteRenderer } from "../chat";
import { type PaletteCommand, registerCommands } from "../shell/commands";
import { registerSlot } from "../shell/slots";
import { shell, useShell } from "../shell/store";
import { GroupCardNote } from "./GroupCardNote";
import { GroupChat } from "./GroupChat";
import { GroupsSection, RailGroups } from "./GroupsSection";
import { groupActions, useGroups } from "./hooks";
import { mountGroupsHost } from "./host";
import { groupOrder } from "./logic";
import { openGroupDialog } from "./store";

// Loaded by the shell's loadFeatures before the first render (T41). The roster's Groups
// section, the group chat in the chat column, the "In the group" note in a member's own
// chat, the palette's group commands, and the group dialogs.

registerSlot("rosterGroups", GroupsSection);
registerSlot("railGroups", RailGroups);
registerSlot("groupChat", GroupChat);
registerNoteRenderer("group_card", GroupCardNote);

registerCommands("groups", () => {
  const { groups } = useGroups();
  const openId = useShell((s) => s.selectedGroupId);
  const botCount = useAppStore((s) => Object.keys(s.bots).length);
  const out: PaletteCommand[] = groupOrder(groups, Date.now()).map((group) => ({
    id: `group:${group.id}`,
    group: "bots",
    label: t("groups.palette.open", { name: group.name }),
    keywords: ["group"],
    run: () => shell().openGroup(group.id),
  }));
  if (botCount >= 2) {
    out.push({
      id: "groups.new",
      group: "actions",
      label: t("groups.palette.newGroup"),
      keywords: ["group", "team", "several bots"],
      needsDaemon: true,
      run: () => openGroupDialog({ kind: "create" }),
    });
  }
  const open = groups.find((g) => g.id === openId);
  if (open) {
    out.push(
      {
        id: "groups.edit",
        group: "actions",
        label: t("groups.palette.edit", { name: open.name }),
        keywords: ["group", "members", "lead"],
        run: () => openGroupDialog({ kind: "edit", groupId: open.id }),
      },
      {
        id: "groups.stop",
        group: "actions",
        label: t("groups.palette.stop", { name: open.name }),
        keywords: ["stop", "group"],
        needsDaemon: true,
        disabled: open.status.activeBotIds.length === 0,
        run: () => {
          void groupActions.stop(open.id);
        },
      },
    );
  }
  return out;
});

if (typeof window !== "undefined" && typeof document !== "undefined") mountGroupsHost();

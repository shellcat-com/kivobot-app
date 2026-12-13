import { detectPlatform } from "@kivobot/ui";
import { t } from "../../copy/en";
import { useAppStore, useBot } from "../../hooks";
import { registerMessageAction, registerNoteRenderer } from "../chat";
import { registerDetailsSlot } from "../panels/store";
import { registerCommands } from "../shell/commands";
import { matchesKeys, shortcutKeys } from "../shell/keys";
import { anyDialogOpen, useShell } from "../shell/store";
import { HandOffInNote, HandOffOutNote } from "./HandOffNote";
import { MESSAGE_ACTIONS } from "./MessageActions";
import { ShareGrantList } from "./ShareGrantList";
import { openHandOff, ownDialogOpen } from "./store";

// Loaded by the shell's loadFeatures before the first render. The hand-off notes, three
// message actions, "Shared with" in the details panel, the palette's "Hand off…", and
// mod+Shift+H for the open chat. The dialog itself renders in the menus feature's host.

registerNoteRenderer("handoff_out", HandOffOutNote);
registerNoteRenderer("handoff_in", HandOffInNote);
for (const action of MESSAGE_ACTIONS) registerMessageAction(action);
registerDetailsSlot("sharedWith", ShareGrantList);

registerCommands("handoff", () => {
  const bot = useBot(useShell((s) => s.selectedBotId));
  if (!bot) return [];
  return [
    {
      id: "handoff.open",
      group: "actions",
      label: t("handoff.palette.handOff", { name: bot.name }),
      keywords: ["hand off", "handoff", "give", "pass"],
      shortcut: "mod+shift+h",
      needsDaemon: true,
      run: () => openHandOff(bot.id),
    },
  ];
});

if (typeof window !== "undefined") {
  const platform = detectPlatform();
  window.addEventListener("keydown", (event) => {
    if (event.defaultPrevented) return;
    if (!matchesKeys(event, shortcutKeys("handOff"), platform)) return;
    const app = useAppStore.getState();
    const shellState = useShell.getState();
    if (!app.ready || app.settings?.onboardingDone !== true || anyDialogOpen(shellState)) return;
    // An open hand-off dialog keeps its note, and Rename and the others stay on top.
    if (ownDialogOpen()) return;
    if (!shellState.selectedBotId || !app.bots[shellState.selectedBotId]) return;
    event.preventDefault();
    openHandOff(shellState.selectedBotId);
  });
}

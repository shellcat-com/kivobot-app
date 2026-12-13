import { detectPlatform } from "@kivobot/ui";
import { useAppStore, useBot } from "../../hooks";
import { registerNoteRenderer } from "../chat";
import { botIdFromHash } from "../handoff/link";
import { ownDialogOpen } from "../handoff/store";
import { registerCommands } from "../shell/commands";
import { isMod } from "../shell/keys";
import { registerSlot, useSlot } from "../shell/slots";
import { anyDialogOpen, shell, useShell } from "../shell/store";
import { reportFailure } from "./actions";
import { BackFromSnoozeNote } from "./BackFromSnoozeNote";
import { BotMenu } from "./BotMenu";
import { menuCommands } from "./commands";
import { mountMenusHost } from "./host";
import { RowMark } from "./RowMark";
import { SnoozedGroup } from "./SnoozedGroup";
import { isTextTarget, runLatestUndo } from "./undo";
import { noteWakes, useWoken } from "./woken";

// Loaded by the shell's loadFeatures before the first render (T09's registry). Fills the
// roster's slots (the bot menu, the Snoozed group, the marks), adds the menu's items to the
// palette, draws the "Back from snooze" note, and starts the feature's own overlays.

registerSlot("botMenu", BotMenu);
registerSlot("snoozedGroup", SnoozedGroup);
registerSlot("rosterRowMark", RowMark);
registerNoteRenderer("back_from_snooze", BackFromSnoozeNote);

registerCommands("menus", () => {
  const bot = useBot(useShell((s) => s.selectedBotId));
  const hasPanel = useSlot("panel") !== undefined;
  return bot ? menuCommands(bot, new Date(), hasPanel) : [];
});

if (typeof window !== "undefined" && typeof document !== "undefined") {
  mountMenusHost();

  // "Back from snooze": watch for bots the daemon woke, and clear the mark once opened.
  useAppStore.subscribe((state, before) => {
    if (state.bots !== before.bots) noteWakes(before.bots, state.bots);
  });
  useShell.subscribe((state, before) => {
    if (state.selectedBotId !== before.selectedBotId && state.selectedBotId) {
      useWoken.getState().clear(state.selectedBotId);
    }
  });

  // mod+Z runs the newest Undo while its notice shows, unless the key belongs to a text field
  // or a dialog is open in front of the notice.
  const platform = detectPlatform();
  window.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.key.toLowerCase() !== "z" || event.shiftKey) return;
    if (!isMod(event, platform) || isTextTarget(event.target)) return;
    if (anyDialogOpen(useShell.getState()) || ownDialogOpen()) return;
    if (runLatestUndo(reportFailure)) event.preventDefault();
  });

  // A bot link (Copy, "Link to this bot") opens that bot once the roster has loaded.
  const openFromHash = () => {
    const id = botIdFromHash(window.location.hash);
    if (!id) return false;
    const state = useAppStore.getState();
    if (!state.ready) return false;
    if (state.bots[id]) shell().openBot(id);
    history.replaceState(null, "", window.location.pathname + window.location.search);
    return true;
  };
  if (botIdFromHash(window.location.hash) && !openFromHash()) {
    const stop = useAppStore.subscribe((state) => {
      if (state.ready && openFromHash()) stop();
    });
  }
  window.addEventListener("hashchange", () => void openFromHash());
}

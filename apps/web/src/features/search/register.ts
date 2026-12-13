import { t } from "../../copy/en";
import { registerDetailsSlot } from "../panels";
import { registerCommands, registerSlot, SHORTCUTS } from "../shell";
import { shell } from "../shell/store";
import { HistoryList } from "./HistoryList";
import { SearchPalette } from "./SearchPalette";

// Search and history (T38): the palette's search across chats, its command, and the History
// list in a bot's details. Loaded by shell/loadFeatures.ts.

registerSlot("paletteSearch", SearchPalette);

registerCommands("search", () => [
  {
    id: "search.chats",
    group: "actions",
    label: t("search.command"),
    keywords: [t("search.shortcut"), t("search.history.title")],
    shortcut: SHORTCUTS.searchChats,
    needsDaemon: true,
    run: () => shell().openSearch(),
  },
]);

registerDetailsSlot("history", HistoryList);

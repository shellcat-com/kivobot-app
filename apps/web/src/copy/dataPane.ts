// Copy for the Data pane in Settings (M2, T35).

const dataPane = {
  nav: "Data",
  where: "Where things live",
  whereHelp: "Everything stays on this Mac.",
  kind: {
    data: "Data folder",
    database: "Database",
    workspaces: "Bot workspaces",
    logs: "Logs",
    appIcons: "App icons",
  },
  kindHelp: {
    data: "Settings, memory, logs, and the database.",
    database: "Chats, runs, and bots.",
    workspaces: "The folders new bots work in. A bot can use another folder.",
    logs: "What happened, for fixing problems. No messages.",
    appIcons: "Saved app logos.",
  },
  size: "{size}",
  sizeUnknown: "Size unknown",
  copy: "Copy path",
  copyLabel: "Copy the path of {name}",
  copied: "Copied",
  copyFailed: "Could not copy. Select the path and copy it.",
  loading: "Loading",
  failed: "Could not read the folders. {reason}",
  retry: "Try again",
  history: "Chat history",
  historyHelp: "Export or clear one bot's chat. Its memory and files stay.",
  bot: "Bot",
  pickBot: "Pick a bot",
  noBots: "No bots yet.",
  export: "Export chat",
  exportHelp: "A zip with the chat as Markdown and as JSON.",
  exporting: "Exporting",
  exported: "Saved {file}.",
  exportFailed: "Could not export. {reason}",
  clear: "Clear chat",
  clearHelp: "Removes the messages from {name}'s chat. You can undo it for 10 seconds.",
  clearing: "Clearing",
  cleared: "{name}'s chat is cleared.",
  clearedNothing: "{name}'s chat is already empty.",
  undo: "Undo",
  undoIn: "Undo, {seconds} s left",
  undone: "{name}'s chat is back.",
  undoLate: "Too late to undo. {name}'s chat was already cleared.",
  undoFailed: "Could not undo. {reason}",
  clearFailed: "Could not clear. {reason}",
  groupHistory: "Group chats",
  groupHistoryHelp: "Export one group's chat. The bots' own chats stay out of it.",
  group: "Group",
  pickGroup: "Pick a group",
};

export default dataPane;

declare module "./en" {
  interface CopyBook {
    dataPane: typeof dataPane;
  }
}

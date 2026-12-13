// Copy for the Keyboard shortcuts pane in Settings and the shortcuts dialog (M2, T35).

const shortcuts = {
  nav: "Keyboard shortcuts",
  change: "Change shortcuts",
  sidebarAlt: "Collapse or expand the sidebar, second keys",
  group: {
    general: "General",
    bots: "Bots",
    chat: "Chat",
  },
  help: "Click a shortcut, then press the new keys. Esc cancels.",
  record: "Change {name}, now {keys}",
  recording: "Press the new keys",
  recordingFor: "Press the new keys for {name}. Esc cancels.",
  cantChange: "Can't be changed",
  fixedHelp: "Part of the message box or a range of keys, so it stays as it is.",
  resetRow: "Reset {name}",
  resetAll: "Reset all",
  resetAllHelp: "Every shortcut goes back to its default keys.",
  saved: "{name} is now {keys}.",
  problem: {
    needsModifier: "Use {mods} in the keys. {alt} and Shift alone type characters.",
    reserved: "Your browser or Mac uses {keys}. Pick other keys.",
    taken: "{keys} is already used by “{other}”. Pick other keys, or change that one first.",
  },
};

export default shortcuts;

declare module "./en" {
  interface CopyBook {
    shortcuts: typeof shortcuts;
  }
}

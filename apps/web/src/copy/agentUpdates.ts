// Copy for the Updates dialog and Settings → Updates (M2, T51): updates for the agent
// programs, which run only when the user clicks Update. KivoBot's own updates in the Mac app
// are T57's, in copy/updates.ts.

const agentUpdates = {
  title: "Updates",
  description: "Your agent programs and their newest versions.",
  nav: "Updates",
  menuItem: "Updates",
  menuItemCount: "Updates ({n})",
  dotLabel: "Updates available",
  paletteCheck: "Check for updates",
  close: "Close",
  loading: "Loading updates",
  empty: "Everything is up to date.",
  noPrograms: "No agent programs are installed yet.",
  offline: "Updates need KivoBot running. {reason}",
  offlineReason: "Reconnecting to KivoBot.",
  checkFailed: "Could not check for updates. {reason}",
  checkedAt: "Last checked {time}",
  neverChecked: "Not checked yet",
  checking: "Checking…",
  checkNow: "Check now",
  updateAll: "Update all ({n})",
  updateAllNone: "Update all",
  updateAllReason: "Nothing has an update.",
  cancel: "Cancel",
  cancelUpdates: "Cancel updates",
  versions: {
    newer: "{current} → {latest}",
    upToDate: "{current} · Up to date",
    unknown: "Version unknown",
  },
  methods: {
    npm: "Installed with npm",
    brew: "Homebrew",
    brew_cask: "Homebrew cask",
    uv: "uv",
    pipx: "pipx",
    self: "Its own updater",
    none: "Unknown",
  },
  button: {
    update: "Update",
    waiting: "Waiting",
    updating: "Updating",
    updated: "Updated",
    tryAgain: "Try again",
  },
  buttonLabel: "Update {name}",
  updatedTo: "Updated to {version}",
  output: "Output",
  showOutput: "Show output",
  hideOutput: "Hide output",
  showAll: "Show all output",
  showAllFailed: "Could not open the full output.",
  noOutput: "No output yet.",
  copy: "Copy",
  copied: "Copied",
  copyLabel: "Copy the command",
  working: {
    one: "1 bot is working. New runs wait until updates finish.",
    many: "{n} bots are working. New runs wait until updates finish.",
    whenDone: "Update when they finish",
    stop: "Stop them and update",
    cancel: "Cancel",
  },
  kivobot: {
    name: "KivoBot",
    browser: "Updates for KivoBot come with the Mac app. Download the newest Mac app to update.",
    method: "The Mac app",
    install: "Download and install",
    restart: "Restart now",
  },
  pane: {
    dailyTitle: "Check for updates every day",
    dailyHelp: "KivoBot only checks. It installs nothing until you click Update.",
    programs: "Agent programs",
  },
  providerButton: "Update",
  providerHelp: "Updates run only when you click Update. You can watch the output as it runs.",
};

export default agentUpdates;

declare module "./en" {
  interface CopyBook {
    agentUpdates: typeof agentUpdates;
  }
}

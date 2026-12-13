// Copy for updates in Settings → About, and start at login in Settings → General (M3, T57).
// Both show only in the Mac app.

const updates = {
  group: "Updates",
  check: "Check for updates",
  checkNow: "Check now",
  install: "Download and install",
  restart: "Restart now",
  status: {
    noAddress: "Updates are off. This copy of KivoBot has no update address, so it never checks.",
    idle: "KivoBot {version}. Not checked yet.",
    checking: "Checking…",
    upToDate: "KivoBot {version} is the latest version.",
    available: "Version {version} is ready to download.",
    downloading: "Downloading version {version}… {percent}",
    downloadingPlain: "Downloading version {version}…",
    ready: "Version {version} is installed. Restart KivoBot to use it.",
    translocated:
      "macOS is running KivoBot from a temporary copy, which can't update. Move KivoBot to Applications and open it from there.",
  },
  checked: "Last checked {time}.",
  automatic: "Automatic updates",
  automaticHelp:
    "Checks every 6 hours and installs new versions. A new version starts the next time KivoBot opens.",
  automaticOff:
    "Available once KivoBot has an update address. Until then it never checks for updates.",
  failed: "That didn't work. Try again.",
  login: {
    group: "This Mac",
    title: "Start at login",
    help: "Opens KivoBot hidden in the Dock when you log in, so your bots and routines are ready.",
    translocated:
      "macOS is running KivoBot from a temporary copy. Move KivoBot to Applications and open it from there first.",
    noBundle: "Only the KivoBot app can start at login.",
    path: "KivoBot's folder name has a character the login item can't hold. Move KivoBot to Applications.",
  },
};

export default updates;

declare module "./en" {
  interface CopyBook {
    updates: typeof updates;
  }
}

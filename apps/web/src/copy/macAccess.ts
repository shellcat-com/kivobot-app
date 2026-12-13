// Copy for how KivoBot reaches Calendar and Reminders (M2, T44): its own Calendar helper, or
// AppleScript, and the macOS permission for the helper. Shown in the app's details.

const macAccess = {
  heading: "How KivoBot reaches {name}",
  path: {
    eventkit:
      "Through KivoBot Calendar helper, a small program KivoBot built on this Mac. It is quick with large calendars and lists each repeat of a repeating event.",
    applescript: "Through AppleScript. It is slower, and it can miss repeats of a repeating event.",
  },
  fallback: {
    no_xcode:
      "KivoBot builds its faster Calendar helper with Xcode, which is not on this Mac. To use the helper, install Xcode from the App Store, then connect {name} again.",
    helper_failed:
      "KivoBot could not build or start its faster Calendar helper. Connect {name} again to try once more.",
  },
  prompt: {
    title: "macOS asks first",
    body: "When you connect {name}, macOS asks whether KivoBot Calendar helper may use your {data}. Choose Allow.",
    later: "You can change it later in System Settings, Privacy & Security, {page}.",
  },
  denied: {
    title: "macOS has not let KivoBot use your {data}",
    body: "In System Settings, open Privacy & Security, then {page}, and turn on KivoBot Calendar helper (kivobot-eventkit).",
    thenConnect: "Then press Connect again.",
    thenAsk: "Then ask the bot again.",
    open: "Open System Settings",
    couldNotOpen: "System Settings did not open. Open it from the Apple menu.",
  },
  data: {
    calendar: "calendars",
    reminders: "reminders",
  },
  page: {
    calendar: "Calendars",
    reminders: "Reminders",
  },
};

export default macAccess;

declare module "./en" {
  interface CopyBook {
    macAccess: typeof macAccess;
  }
}

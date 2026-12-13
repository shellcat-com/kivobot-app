// Copy for Your menu and its usage summary (T32).

const yourMenu = {
  label: "Your menu",
  open: "{name}. Open your menu",
  onThisMac: "On this Mac",
  settings: "Settings",
  shortcuts: "Keyboard shortcuts",
  theme: "Theme",
  help: "Help",
  diagnostics: "Diagnostics",
  about: "About KivoBot",
  pauseAll: "Pause all bots",
  resumeAll: "Resume all bots",
  pausedNote: "All bots are paused",
  scheme: {
    system: "Match the system",
    light: "Light",
    dark: "Dark",
  },
  lightLook: "Light look",
  darkLook: "Dark look",
  usage: {
    title: "Usage",
    today: "Today",
    runs: "{n} runs",
    oneRun: "1 run",
    tokens: "{n} tokens",
    loading: "Loading usage",
    unavailable: "Usage is not available right now.",
    noProviders: "No provider is connected yet.",
    noLimitData: "No limit data",
    afterRun: "Limits show after a run",
    used: "{n}% used",
    resets: "Resets {time}",
    resetsIn: "Resets in {time}",
    tomorrow: "tomorrow, {time}",
    minutes: "{n} min",
    hours: "{n} h",
    window: {
      fiveHour: "5-hour",
      weekly: "Weekly",
      hours: "{n}-hour",
      days: "{n}-day",
      other: "Limit",
    },
    state: {
      ok: "Within limit",
      close: "Close to limit",
      reached: "Limit reached",
    },
    windowLabel: "{window} limit, {used}",
  },
};

export default yourMenu;

declare module "./en" {
  interface CopyBook {
    yourMenu: typeof yourMenu;
  }
}

// Copy for the settings dialog and its General, Diagnostics, and About panes (T09).

const settings = {
  title: "Settings",
  close: "Close settings",
  search: "Search settings",
  searchResults: "Search",
  noMatch: "No settings match",
  retry: "Try again",
  couldNotSave: "Could not save. {reason}",
  resetRow: "Reset {setting}",
  you: {
    noName: "You",
    addName: "Add your name",
    edit: "Name and time zone",
    open: "Your name and time zone, in General",
  },
  nav: {
    label: "Settings sections",
    general: "General",
    providers: "Providers",
    diagnostics: "Diagnostics",
    about: "About",
  },
  group: {
    app: "App",
    agents: "Agents",
    help: "Help",
  },
  unit: {
    minutes: "minutes",
    seconds: "seconds",
  },
  stepper: {
    less: "Less",
    more: "More",
  },
  mode: {
    read_only: "Read only",
    ask: "Ask first",
    auto_edit: "Auto edit",
    full_auto: "Full auto",
  },
  general: {
    you: "You",
    running: "Running",
    safety: "Safety",
    name: "Your name",
    nameHelp: "Your bots use this name when they talk to you.",
    namePlaceholder: "Your name",
    timeZone: "Time zone",
    timeZoneHelp: "Used for routines and for the times bots write.",
    concurrent: "Runs at once",
    concurrentHelp: "How many bots can work at the same time. Others wait their turn.",
    keepAwake: "Keep this Mac awake",
    keepAwakeHelp: "Stops the Mac from sleeping while a bot works.",
    runTimeout: "Time limit for a run",
    runTimeoutHelp: "A run that takes longer is stopped.",
    routineTimeout: "Time limit for a routine",
    routineTimeoutHelp: "A routine's run that takes longer is stopped.",
    idleEngine: "Close idle agent programs after",
    idleEngineHelp: "An agent program with nothing to do is closed to save memory.",
    defaultMode: "Mode for new bots",
    defaultModeHelp: "What a new bot may do without asking. Each bot can change it.",
    fullAutoPerBot: "chosen per bot",
    fullAuto: "Allow Full auto",
    fullAutoHelp:
      "Lets you give a bot Full auto, where it runs commands and changes files with no questions.",
  },
  fullAutoConfirm: {
    title: "Allow Full auto?",
    body: "A bot in Full auto runs any command and changes any file it can reach, without asking you first. A mistake or a harmful instruction in a web page can delete or leak your files.",
    after:
      "This only makes Full auto possible. Each bot still starts in its own mode, and you choose Full auto for one bot at a time.",
    cancel: "Keep it off",
    submit: "Allow Full auto",
  },
  diagnostics: {
    intro: "What KivoBot knows about this Mac and itself. Useful when something goes wrong.",
    loading: "Loading system info",
    failed: "Could not read the system info. {reason}",
    checkAgain: "Check again",
    thisMac: "KivoBot and this Mac",
    storage: "Storage",
    work: "Work",
    version: "Version",
    versionValue: "{version}, protocol {protocol}",
    system: "System",
    memory: "Memory",
    memoryValue: "{free} GB free of {total} GB",
    memoryTotal: "{total} GB",
    dataFolder: "Data folder",
    database: "Database",
    databaseOk: "Working, {size}",
    databaseBad: "Has a problem. Restart KivoBot. If it stays, keep a copy of the data folder.",
    logs: "Logs",
    runs: "Runs",
    runsValue: "{active} running, {queued} waiting, {max} at once",
    runsPaused: "Paused. {active} running, {queued} waiting",
    engines: "Agent programs running",
    noEngines: "None",
    unknown: "Unknown",
    kb: "{n} KB",
    mb: "{n} MB",
    state: {
      checking: "checking",
      connected: "ready",
      needs_sign_in: "not signed in",
      not_installed: "not installed",
      untested_version: "untested version",
      error: "error",
    },
  },
  about: {
    title: "About",
    details: "Details",
    tagline: "A team of AI bots on the agent programs you already have.",
    version: "Version",
    privacy: "Runs on this Mac",
    privacyHelp:
      "Your chats, memory, and settings stay in KivoBot's data folder. Nothing goes to a KivoBot server.",
    credentials: "Your sign-ins",
    credentialsHelp:
      "Each provider keeps its own sign-in. KivoBot never reads or stores your passwords or tokens.",
  },
};

export default settings;

declare module "./en" {
  interface CopyBook {
    settings: typeof settings;
  }
}

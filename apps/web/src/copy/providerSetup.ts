// Copy for more agents, the free model setup, updates, and launch settings in Providers (T40).

const providerSetup = {
  notInstalled: "Not installed ({n})",
  notInstalledHelp: "Agent programs KivoBot can use once you install them.",
  docs: "{provider} documentation",
  isolation: {
    none: "KivoBot cannot keep {provider} from loading your own MCP servers. A bot on it may use them.",
  },
  free: {
    open: "Set up a free model",
    title: "Set up a free model",
    description: "OpenCode runs free models with no account. KivoBot walks you through it.",
    stepInstall: "Install OpenCode",
    stepModel: "Choose a free model",
    stepUse: "Use it for new bots",
    installHelp: "Paste this in Terminal. KivoBot never installs programs itself.",
    checkAgain: "Check again",
    checking: "Checking for OpenCode",
    notFound: "OpenCode is not on this Mac yet. Install it, then press Check again.",
    found: "OpenCode {version} is ready.",
    foundNoVersion: "OpenCode is ready.",
    notWorking: "OpenCode is installed but not working. {reason}",
    switchedOff: "OpenCode is switched off in Providers. Switch it on to use it.",
    switchOn: "Switch on OpenCode",
    noFree: "OpenCode did not list any free models right now. Press Check again in a minute.",
    loadingModels: "Loading free models",
    modelsLabel: "Free models",
    privacy:
      "Free models may let the provider keep or train on your prompts. Use them for work you would share.",
    use: "Use for new bots",
    saving: "Saving",
    done: "New bots start on OpenCode with {model}.",
    createBot: "Create a bot",
    close: "Close",
    failed: "Could not save. {reason}",
  },
  version: {
    title: "Version",
    installed: "Installed: {version}",
    latest: "Newest: {version}",
    upToDate: "Up to date",
    updateAvailable: "Update available",
    unknownLatest: "KivoBot could not read the newest version.",
    updateHelp: "To update, paste this in Terminal. KivoBot never updates programs itself.",
    noCommand: "Update {provider} with the steps on its website.",
  },
  launch: {
    title: "Launch settings",
    args: "Launch arguments",
    argsHelp: "Added after KivoBot's own when it starts {provider}. Separate them with spaces.",
    argsPlaceholder: "None",
    argsNotAcp:
      "KivoBot starts {provider} with its own arguments. Use variables to change how it runs.",
    folder: "Working folder",
    folderHelp: "Where the agent program starts. Leave empty to start in the bot's folder.",
    folderPlaceholder: "The bot's folder",
    env: "Variables",
    envHelp:
      "Kept in your Mac's Keychain and read only when KivoBot starts {provider}. KivoBot never shows a saved value again.",
    envNone: "No variables.",
    envSaved: "Saved in Keychain",
    envName: "Name",
    envValue: "Value",
    envNamePlaceholder: "GEMINI_API_KEY",
    envAdd: "Save variable",
    envRemove: "Remove {name}",
    envFailed: "Could not save the variable. {reason}",
    envLoadFailed: "Could not read the variable names. {reason}",
    saved: "Saved",
  },
  custom: {
    title: "Custom agent",
    help: "Any program that speaks the Agent Client Protocol over stdio.",
    open: "Add a custom agent",
    name: "Name",
    namePlaceholder: "My agent",
    command: "Program",
    commandHelp: "The full path to the program.",
    commandPlaceholder: "/usr/local/bin/my-agent",
    args: "Arguments",
    argsHelp: "The arguments that start it as an ACP agent, separated by spaces.",
    argsPlaceholder: "acp",
    folder: "Working folder",
    folderHelp: "Optional. Where the program starts. Empty: the bot's folder.",
    folderPlaceholder: "The bot's folder",
    submit: "Add agent",
    back: "Back",
    untested:
      "KivoBot cannot check what a custom agent does with your MCP servers or files. Use one you trust.",
  },
  commands: {
    freeModel: "Set up a free model",
    addCustom: "Add a custom agent",
  },
  onboarding: {
    free: "No agent program yet? Set up a free model",
  },
};

export default providerSetup;

declare module "./en" {
  interface CopyBook {
    providerSetup: typeof providerSetup;
  }
}

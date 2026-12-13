// Copy for Providers, the sign-in terminal, and provider states (T09).

const connections = {
  title: "Providers",
  listLabel: "Providers on this Mac",
  refresh: "Refresh",
  refreshFailed: "Could not check the providers. {reason}",
  checked: "Checked {when}",
  retry: "Try again",
  close: "Close",
  needsDaemon: "Waiting for KivoBot to reconnect",
  couldNotSave: "Could not save. {reason}",
  untested: "Untested",
  offShort: "Switched off",
  useProvider: "Use {provider}",
  empty: "No providers found",
  emptyHelp:
    "KivoBot runs your bots on agent programs you install yourself. Install one, sign in, then press Refresh.",
  advanced: "Advanced",
  checkInterval: "Provider check interval",
  checkIntervalHelp: "How often KivoBot checks versions, sign-in, and models. 0 turns it off.",
  billingPrefix: "Billing:",
  state: {
    checking: "Checking",
    connected: "Signed in",
    connectedPlan: "Signed in · {plan}",
    connectedFree: "Ready · Free models",
    connectedLocal: "Ready · Runs on this Mac",
    needsSignIn: "Not signed in",
    notInstalled: "Not installed",
    untestedVersion: "Version {version} is untested",
    error: "Not working",
  },
  reason: {
    off: "Switched off in Providers",
    checking: "Still checking",
    needsSignIn: "Not signed in",
    notInstalled: "Not installed",
    error: "Not working right now",
  },
  startError: {
    needs_sign_in:
      "{provider} is not signed in. Open sign-in in Providers, then send your message again.",
    foreign_mcp:
      "{provider} loaded an MCP server that is not KivoBot's, so KivoBot closed the session to keep this bot to its own tools. Remove the extra server from your {provider} settings, then try again.",
    protocol_version:
      "This version of {provider} talks in a way KivoBot does not know. Update {provider} or KivoBot, then press Refresh.",
    start_timeout:
      "{provider} did not start in time. Send your message again. If it keeps happening, check that {provider} opens in Terminal.",
    engine_exited:
      "{provider} stopped while it was starting. Send your message again. Diagnostics has details.",
    engine_error:
      "{provider} reported an error and could not start. Send your message again, or check Diagnostics.",
  },
  billing: {
    plan: "Uses your {provider} plan limits",
    api_key: "Billed per token to your API key",
    free: "Free model. The provider may keep or train on prompts",
    local: "Runs on this Mac. Nothing leaves it",
    unknown: "Check the provider for pricing",
  },
  tag: {
    free: "Free",
    local: "Local",
    plan: "Plan",
    paid: "Paid",
    experimental: "Experimental",
  },
  detail: {
    status: "Status",
    untestedVersion:
      "KivoBot was tested with another version of {provider}. It should still work. If something breaks, Diagnostics has details.",
    untestedPreset:
      "KivoBot has not been tried with {provider} yet. It is built from {provider}'s own documents.",
    errorNext: "Press Refresh to check again. Diagnostics has details.",
    off: "Switched off. New bots cannot use {provider}, and bots that use it show a notice.",
    signInHelp: "Sign in with {provider}'s own command. KivoBot never sees your password or token.",
    openSignIn: "Open sign-in",
    displayName: "Display name",
    displayNameHelp: "The name bots and menus show for this provider.",
    binaryPath: "Binary path",
    binaryPathHelp: "The {provider} program KivoBot starts. Leave empty to use the one it found.",
    binaryPathNone: "Not found",
  },
  models: {
    title: "Models",
    loading: "Loading models",
    failed: "Could not load the models. {reason}",
    none: "{provider} did not list any models. It uses its own default.",
    notReady: "Models show here once {provider} is ready.",
    filter: "Filter models",
    count: "{n} models, {favorites} favourites",
    countOne: "{n} models, 1 favourite",
    favorites: "Favourites",
    all: "All",
    default: "Default",
    noMatch: "No models match.",
    star: "Add {model} to favourites",
    unstar: "Remove {model} from favourites",
    show: "Show {model} in the model picker",
    freeNote:
      "Free models may let the provider keep or train on your prompts. Use them for work you would share.",
    prefsFailed: "Could not save that change. {reason}",
  },
  install: {
    step1: "Install {provider}. Paste this in Terminal:",
    step1NoCommand: "Install {provider} with the steps on its website.",
    step2: "Sign in to {provider} with its own sign-in.",
    step3: "Come back and press Refresh.",
    thenSignIn: "After installing, sign in to the provider, then press Refresh.",
    copy: "Copy command",
    copied: "Copied",
  },
  add: {
    open: "Add provider",
    title: "Add provider",
    description: "Providers that work with this version of KivoBot.",
    inList: "In the list",
    allThere: "Every provider this version supports is already in the list.",
    submit: "Add {provider}",
    failed: "Could not add the provider. {reason}",
  },
  signIn: {
    title: "Sign in to {provider}",
    description: "This runs {provider}'s own sign-in. Follow its steps here or in your browser.",
    starting: "Starting {provider}'s sign-in",
    running: "Waiting for you to finish signing in",
    signedIn: "Signed in to {provider}",
    checking: "Checking {provider}",
    notReady: "{provider} is not ready yet. Status: {state}",
    stopQuestion: "Stop signing in?",
    keepGoing: "Keep signing in",
    stop: "Stop sign-in",
    exited: "Sign-in stopped with code {code}. Try again.",
    failed: "Could not start the sign-in. {reason}",
    lost: "Lost the connection to KivoBot, so the {provider} sign-in closed. Open it again when KivoBot is back.",
    privacy: "What you type goes straight to the provider. KivoBot does not keep it.",
    cancel: "Cancel",
    done: "Done",
  },
};

export default connections;

declare module "./en" {
  interface CopyBook {
    connections: typeof connections;
  }
}

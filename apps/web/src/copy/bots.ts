// Copy for creating, deleting, and heading a bot (T09).

const bots = {
  cancel: "Cancel",
  close: "Close",
  create: {
    title: "New bot",
    nameLabel: "Name",
    namePlaceholder: "Name your bot",
    nameTooLong: "Use {n} characters or fewer.",
    needsName: "Give the bot a name first.",
    needsProvider: "Pick a provider that is ready.",
    offline: "Waiting for KivoBot to reconnect.",
    runsOn: "Runs on",
    pickProvider: "Pick a provider",
    noProvider: "No provider is ready yet.",
    openProviders: "Open Providers",
    surprise: "Surprise me",
    fromTemplate: "Start from a template",
    submit: "Create bot",
    failed: "Could not create the bot. {reason}",
  },
  picker: {
    shape: "Shape",
    colour: "Colour",
  },
  delete: {
    title: "Delete {name}?",
    goesTitle: "This is deleted",
    goesBody: "{name}'s chat, memory, routines, and saved permissions. You cannot undo this.",
    staysTitle: "This stays",
    staysBody: "The files in its folder stay on your Mac:",
    primaryNote: "This is your main bot. Deleting it leaves your team without a lead.",
    submit: "Delete bot",
    failed: "Could not delete the bot. {reason}",
  },
  header: {
    noProvider: "No provider",
    openDetails: "{name}, {label}. Open details ({keys})",
  },
  issue: {
    noProvider: "{name}'s provider is gone. Pick another one in its details.",
    providerOff: "{provider} is switched off in Providers, so {name} cannot start new work.",
    providerNotReady: "{provider}: {reason}",
    openProviders: "Open Providers",
  },
};

export default bots;

declare module "./en" {
  interface CopyBook {
    bots: typeof bots;
  }
}

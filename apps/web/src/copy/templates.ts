// Copy for the template gallery and its detail view (T17). Master plan 8.8 and 5.2.

const templates = {
  title: "Start from a template",
  close: "Close",
  search: {
    label: "Search templates",
    placeholder: "Search templates",
  },
  categories: {
    label: "Category",
    all: "All",
    work: "Work",
    code: "Code",
    research: "Research",
    writing: "Writing",
    personal: "Personal",
  },
  loading: "Loading templates",
  waiting: "Waiting for KivoBot to reconnect.",
  loadFailed: "Could not load the templates. {reason}",
  retry: "Retry",
  empty: {
    title: "No templates match",
    hint: "Try another word, or pick All.",
    clear: "Clear search",
  },
  row: {
    add: "Add",
    addLabel: "Add {name}",
  },
  detail: {
    back: "Back",
    nameLabel: "Name",
    changeLook: "Change look",
    doneLook: "Done",
    looksLabel: "Look",
    whatItDoes: "What it does",
    tryAsking: "Try asking",
    routines: "Routines",
    routineOff: "Off until you turn it on",
    model: "Which model suits it",
    runsOn: "Runs on",
    pickProvider: "Pick a provider",
    noProvider: "No provider is ready yet.",
    openProviders: "Open Providers",
    firstMessage: "{name} says hello first and asks what it needs.",
    create: "Create bot",
    failed: "Could not create the bot. {reason}",
  },
  palette: {
    open: "Start from a template",
  },
};

export default templates;

declare module "./en" {
  interface CopyBook {
    templates: typeof templates;
  }
}

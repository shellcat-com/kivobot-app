// Copy for the New bots pane in Settings (M2, T35).

const newBotDefaults = {
  nav: "New bots",
  title: "A new bot starts with",
  help: "The New bot dialog and templates start from these. You can change each bot later.",
  mode: "Mode",
  modeHelp: "How much a new bot may do before it asks you. The same as Default mode in General.",
  provider: "Program",
  providerHelp: "The program a new bot runs on.",
  bestReady: "The best ready one",
  notReady: "{name} · not ready",
  model: "Model",
  modelHelp: "The model on that program.",
  programDefault: "The program's default",
  modelsLoading: "Loading models",
  modelsFailed: "Could not load models",
  pickProviderFirst: "Pick a program first",
  helpers: "Helpers",
  helpersHelp: "A new bot may ask other programs for help, such as a review.",
};

export default newBotDefaults;

declare module "./en" {
  interface CopyBook {
    newBotDefaults: typeof newBotDefaults;
  }
}

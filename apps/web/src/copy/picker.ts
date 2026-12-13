// Copy for the model picker above the message box (T33).

const picker = {
  title: "Choose a model",
  providers: "Providers",
  thisBot: "This bot",
  setUp: "Set up",
  setUpLabel: "Set up {provider} in Settings",
  notReady: "{provider}: {reason}",
  search: "Search models",
  searchLabel: "Search the models of every provider",
  favorites: "Favourites",
  models: "{provider} models",
  noMatch: "No model matches “{query}”.",
  loading: "Loading models",
  couldNotLoad: "Could not load the models. {reason}",
  retry: "Try again",
  defaultModel: "Default model",
  defaultTag: "Default",
  favorite: "Add {model} to favourites",
  unfavorite: "Remove {model} from favourites",
  couldNotStar: "Could not change the favourites. {reason}",
  effort: "Effort",
  effortFor: "Effort for {model}",
  noEffort: "{model} has no effort levels.",
  appliesNext: "Applies from your next message.",
  keys: "↑↓ to move, Enter to choose, Esc to close",
  savedChoice: {
    switch: "Models on other providers switch this bot.",
    once: "Models on other providers answer your next message once.",
    reset: "Ask each time",
  },
  switching: "Switching {bot} to {provider}. Writing a summary of the recent chat",
  couldNotSwitch: "Could not switch. {reason}",
  workingReason: "{bot} is working. Stop it first, or choose Ask once.",
  ask: {
    title: "Use {model} with {bot}?",
    body: "{model} runs on {provider}. {bot} runs on {current}.",
    switchTitle: "Switch this bot",
    switchBody:
      "{bot} moves to {provider} and uses {model} from now on. Memory carries over. {current} writes a short summary of the recent chat for the new session.",
    onceTitle: "Ask once",
    onceBody:
      "Only your next message goes to {model}, as a one-off helper. {bot} stays on {current}.",
    remember: "Don't ask again for this bot",
    cancel: "Cancel",
    switch: "Switch this bot",
    once: "Ask once",
    busy: "Writing a summary of the recent chat",
  },
  once: {
    chip: "Next message goes to {model}, once",
    remove: "Send to {bot} instead",
    mentionsKept:
      "Your mentions stay for your next message to {bot}. A one-off helper cannot read other chats.",
  },
  cost: {
    title: "Start a helper on {model}?",
    warning: "{model} is billed per token to your API key. This helper may cost money.",
    allow: "Allow once",
    cancel: "Don't send",
  },
  summary: {
    title: "Summary for the new session",
    showAll: "Show all",
    showLess: "Show less",
  },
};

export default picker;

declare module "./en" {
  interface CopyBook {
    picker: typeof picker;
  }
}

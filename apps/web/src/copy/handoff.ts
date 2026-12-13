// Copy for hand-off, mentions, and share grants (T24, master plan 4.18, 5.2, and 8.10).

const handoff = {
  dialog: {
    title: "Hand off from {name}",
    description: "Another bot takes over this work. Both chats show the hand-off.",
    search: "Search bots",
    list: "Bots to hand off to",
    newBot: "New bot…",
    newBotHint: "Make a bot for this work",
    noOtherBots: "{name} is your only bot. Make a new one to hand off to.",
    noMatch: "No bots match",
    note: "Note",
    notePlaceholder: "What should {name} do with it? (optional)",
    include: "Include",
    includeOptions: {
      last_answer: "Last answer",
      last_task: "Last task",
      all: "Whole chat",
    },
    preview: "What {name} gets",
    previewNoTarget: "What gets sent",
    anyBot: "the bot",
    previewEmpty: "Nothing yet. Only your note goes.",
    previewMore: "{n} more characters",
    previewCut: "Cut to the first 6,000 characters",
    previewLoading: "Loading the chat",
    submit: "Hand off",
    couldNot: "Could not hand off: {reason}",
    retry: "Retry",
    offline: "KivoBot is reconnecting. Hand off when it is back.",
    pick: "Pick a bot to hand off to",
    done: "Handed off to {name}",
    newBotTitle: "New bot for this work",
    newBotName: "Name",
    newBotRunsOn: "Runs on",
    newBotNameEmpty: "Type a name",
    noConnection: "No provider is ready. Connect one in Settings, then Providers.",
    back: "Back to the list",
  },
  palette: {
    handOff: "Hand off from {name}…",
  },
  note: {
    to: "Handed to",
    from: "Handed over from",
    unknownBot: "a deleted bot",
    open: "Open {name}",
    state: {
      waiting: "Waiting to start",
      working: "Working on it",
      needsYou: "Needs you",
      done: "Done",
      failed: "Failed",
      stopped: "Stopped",
      other: "Update",
    },
    yourNote: "Your note",
  },
  actions: {
    quote: "Quote in reply",
    handOffFromHere: "Hand off from here…",
    retry: "Retry",
    couldNotRetry: "Could not retry: {reason}",
  },
  mention: {
    list: "Bots you can point at",
    none: "No bots match",
    remove: "Remove {name}",
    chips: "Bots this message points at",
    label: "@{name}",
    hint: "{name} can read their chat for 24 hours",
    tooMany: "A message can point at {n} bots at most",
  },
  shares: {
    empty: "No other bot can read this chat, and this bot reads no other chat.",
    readsThis: "{name} can read this chat",
    readsOther: "Reads {name}’s chat",
    reason: {
      handoff: "hand-off",
      mention: "mention",
    },
    until: "Until {when}, from a {reason}",
    end: "End",
    endLabel: "End: {what}",
    couldNotLoad: "Could not load: {reason}",
    couldNotEnd: "Could not end it: {reason}",
    retry: "Retry",
    loading: "Loading",
  },
};

export default handoff;

declare module "./en" {
  interface CopyBook {
    handoff: typeof handoff;
  }
}

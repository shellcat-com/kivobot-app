// Copy for the chat (task T08). Plain words, sentence case, no exclamation marks.

const chat = {
  // The message box
  placeholder: "Message {name}",
  placeholderQuestion: "Type your answer, or talk about something else",
  placeholderApproval: "Waiting for your answer",
  messageLabel: "Message {name}",
  send: "Send",
  stop: "Stop",
  sendNowHint: "Enter adds to the queue. {keys} sends now and stops the current work.",
  offlineReason: "Reconnecting to KivoBot. You can send when it is back.",
  couldNotSend: "Could not send. {reason}",
  couldNotStop: "Could not stop. {reason}",
  retrySend: "Try again",
  newConversationStarted: "Started a new conversation",
  couldNotReset: "Could not start a new conversation. {reason}",

  // The queue
  queued: "Queued",
  queuedLabel: "Queued messages",
  removeQueued: "Remove from queue",
  removedFromQueue: "Removed from the queue",
  couldNotRemove: "Could not remove it. {reason}",

  // The transcript
  transcriptLabel: "Chat with {name}",
  loading: "Loading the chat",
  loadingOlder: "Loading older messages",
  loadOlder: "Show older messages",
  couldNotLoad: "Could not load the chat. {reason}",
  retry: "Try again",
  jumpToLatest: "Jump to latest",
  today: "Today",
  yesterday: "Yesterday",
  empty: {
    title: "Say hello to {name}",
    body: "Ask for anything. {name} works in its own folder and asks before risky steps.",
    starter1: "What can you help me with?",
    starter2: "Look at your folder and tell me what is in it",
    starter3: "Remember that I like short answers",
  },
  you: "You",

  // Bot messages
  reasoning: "Thinking",
  reasoningDone: "Thoughts",
  showReasoning: "Show thinking",
  streaming: "{name} is writing",
  replied: "{name} replied: {text}",
  code: {
    copy: "Copy code",
    copied: "Copied",
    language: "{language} code",
  },
  link: {
    blocked: "{text} (link removed)",
  },

  // Message actions
  actions: {
    label: "Message actions",
    copy: "Copy",
    copied: "Copied",
    couldNotCopy: "Could not copy",
  },

  // Activity and tools
  activity: {
    working: "Working",
    open: "Show details",
    close: "Hide details",
    now: "Now: {title}",
    shell: { one: "ran {n} command", other: "ran {n} commands" },
    file_read: { one: "read {n} file", other: "read {n} files" },
    file_edit: { one: "edited {n} file", other: "edited {n} files" },
    file_write: { one: "wrote {n} file", other: "wrote {n} files" },
    search: { one: "searched {n} time", other: "searched {n} times" },
    web_fetch: { one: "opened {n} page", other: "opened {n} pages" },
    web_search: { one: "searched the web {n} time", other: "searched the web {n} times" },
    browser: { one: "used the browser {n} time", other: "used the browser {n} times" },
    mcp: { one: "used {n} tool", other: "used {n} tools" },
    subagent: { one: "started {n} subagent", other: "started {n} subagents" },
    todo: { one: "updated the to-do list", other: "updated the to-do list {n} times" },
    other: { one: "used {n} tool", other: "used {n} tools" },
    failedCount: "{n} failed",
    deniedCount: "{n} denied",
  },
  tool: {
    running: "Running",
    completed: "Done",
    failed: "Failed",
    denied: "Denied",
    output: "Output",
    noOutput: "No output",
    changes: "Changes",
    input: "Input",
  },
  diff: {
    label: "Changes to {file}",
    added: "Added",
    removed: "Removed",
    summary: "{added} added, {removed} removed",
  },
  plan: {
    title: "Plan",
    progress: "{done} of {total} done",
    pending: "To do",
    active: "Now",
    done: "Done",
  },

  // Cards
  cardFromHelper: "From the helper on {label}",
  needsYou: "{name} needs your answer: {title}",
  waitingAbove: "Waiting for your answer above the message box",
  moreCards: "{n} more waiting after this one",
  jumpToCard: "Jump to the card that needs you",
  approval: {
    label: "Approval",
    allowOnce: "Allow once",
    allowAlways: "Always allow",
    deny: "Deny",
    chooseScope: "How long should this be allowed?",
    inThisChat: "In this chat",
    alwaysForBot: "Always for this bot",
    scopeChat: "{covers}. It lasts until you start a new conversation.",
    scopeBot: "{covers}. It lasts from now on. You can remove it in the bot's details.",
    alwaysForApp: "Always, for every bot that may use {app}",
    scopeApp:
      "{covers}. It sets this tool to Always allow in {app}, for every bot that may use it. You can change it in Apps.",
    covers: {
      exactCommand: "Only this exact command: {detail}",
      exactPath: "Only this exact path: {detail}",
      command:
        "This command, also with more arguments, but not with ; | & or other shell symbols: {detail}",
      path: "This path, and everything inside it if it is a folder: {detail}",
      prefix: "Anything that starts with this: {detail}",
    },
    allowedByYou: "You allowed this",
    deniedByYou: "You denied this",
    save: "Save",
    dontSave: "Don't save",
    savedByYou: "You saved this",
    notSavedByYou: "You chose not to save this",
    expired: "Expired. Nobody answered in time.",
    cancelled: "Cancelled. The run ended before an answer.",
    couldNotAnswer: "Could not send your answer. {reason}",
    warning: "Warning",
  },
  question: {
    label: "Question",
    several: "{n} questions",
    send: "Send answer",
    pickAll: "Answer every question to send",
    somethingElse: "Something else",
    somethingElseHint: "Type it in the message box",
    multiHint: "Pick one or more",
    letterHint: "Press a letter to pick",
    botAnswering: "{name} is answering. You can answer too.",
    answeredByYou: "Answered by you",
    answeredByBot: "Answered by {name}",
    answers: "{question}: {answers}",
    noAnswer: "No answer",
    cancelled: "Cancelled. The question was closed.",
    expired: "Expired. Nobody answered in time.",
    couldNotAnswer: "Could not send your answer. {reason}",
  },

  // Notes
  note: {
    label: "Note, {time}:",
    runAgain: "Run again",
    retryRun: "Try again",
    switchProvider: "Switch provider",
    couldNotRunAgain: "Could not run it again. {reason}",
    rateLimited: "{provider} reached its usage limit.",
    rateLimitedReset: "{provider} reached its usage limit. It resets {time}.",
    newConversation: "New conversation",
    failed: "The run failed. {reason}",
    cardExpired: "This needed you and nobody answered in time.",
  },
  helperItem: "Helper on {model}: {title}",
  when: {
    soon: "in a minute",
    minutes: "in {n} minutes",
    today: "at {time}",
    tomorrow: "tomorrow at {time}",
    later: "on {date} at {time}",
  },

  // Model picker
  model: {
    label: "Model and effort",
    default: "Default",
    defaultModel: "Default model",
    effort: "{effort} effort",
    effortHeading: "Effort",
    modelsHeading: "Models",
    loading: "Loading models",
    couldNotLoad: "Could not load models. {reason}",
    retry: "Try again",
    appliesNext: "Applies from your next message.",
    couldNotSave: "Could not change the model. {reason}",
    tags: {
      free: "Free",
      local: "Local",
      plan: "Plan",
      paid: "Paid",
      experimental: "Experimental",
    },
    efforts: {
      minimal: "Minimal",
      low: "Low",
      medium: "Medium",
      high: "High",
      xhigh: "Extra high",
      max: "Max",
    },
  },

  // Bot states, for the header line and announcements
  state: {
    idle: "Idle",
    thinking: "Thinking",
    working: "Working",
    waiting_approval: "Needs you",
    waiting_user: "Needs you",
    blocked: "Blocked",
    done: "Done",
    error: "Error",
    offline: "Offline",
  },
};

export default chat;

declare module "./en" {
  interface CopyBook {
    chat: typeof chat;
  }
}

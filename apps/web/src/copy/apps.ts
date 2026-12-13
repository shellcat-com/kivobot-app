// Copy for the Apps screens (T22). Master plan 4.17, 7.7, 8.9, and the Apps catalogue row of 5.2.

const apps = {
  button: "Apps",
  buttonNeedsYou: "Apps, one needs you",
  title: "Apps",
  intro: "Connect an app once. Every bot you allow can use it.",
  close: "Close",
  back: "All apps",
  readOnly: "Waiting for KivoBot to reconnect.",
  search: {
    label: "Search apps",
    placeholder: "Search apps",
  },
  categories: {
    label: "Category",
    all: "All",
    notes: "Notes",
    tasks: "Tasks",
    calendar: "Calendar",
    people: "People",
    messages: "Messages",
    files: "Files",
    developer: "Developer",
    design: "Design",
    business: "Business",
    automation: "Automation",
    custom: "Custom",
  },
  groups: {
    connected: "Connected",
    mac: "This Mac",
    online: "Online",
    notAvailableCount: "Not available yet ({count})",
  },
  loading: "Loading apps",
  loadFailed: "Could not load the apps. {reason}",
  retry: "Retry",
  empty: {
    title: "No apps match",
    hint: "Try another word, or add the app's server yourself.",
    clear: "Clear search",
  },
  addCustom: "Add a custom connector",
  state: {
    connect: "Connect",
    connecting: "Connecting",
    connected: "Connected",
    reconnect: "Reconnect",
    tryAgain: "Try again",
    connectLabel: "Connect {name}",
    connectingLabel: "Connecting {name}",
    connectedLabel: "{name} is connected. Open details",
    reconnectLabel: "Reconnect {name}",
    tryAgainLabel: "Try connecting {name} again",
    connectingReason: "Finish signing in on the page that opened in your browser.",
  },
  row: {
    needsReconnect: "Sign in again so bots can use it.",
    failed: "Could not connect. {reason}",
  },
  reason: {
    needs_provider_approval:
      "{name} lets only apps it has approved connect. KivoBot is not one yet.",
    needs_client_file:
      "{name} accepts only apps it knows. Open it to paste a client id or set up KivoBot's client file.",
  },
  detail: {
    whatItDoes: "What it does",
    tryAsking: "Try asking",
    server: "Server",
    runBy: {
      online: "{name} runs this server.",
      mac: "KivoBot runs this on this Mac. It controls {name} through macOS automation.",
      custom: "You added this server. KivoBot does not check what it does.",
    },
    address: "Address",
    noAddress: "A command on this Mac",
    connecting:
      "Finish signing in on {name}'s page in your browser. This window updates by itself.",
    openSignIn: "Open the sign-in page again",
    cancel: "Cancel",
    cancelFailed: "Could not cancel. {reason}",
    connectFailed: "Could not connect. {reason}",
    signInUnsafe:
      "The sign-in page's address does not start with https://, so KivoBot did not open it.",
    needsReconnect: "{name} needs you to sign in again. Until then, bots cannot use it.",
    bots: "Bots that may use {name}",
    botsHint: "A new bot may use every connected app. Switch a bot off to keep it out.",
    botsAfterConnect: "After you connect, every bot may use it. You can switch bots off here.",
    noBots: "No bots yet.",
    botSwitch: "{bot} may use {name}",
    botSaveFailed: "Could not save. {reason}",
    disconnect: "Disconnect",
    disconnectTitle: "Disconnect {name}?",
    disconnectBody: "Bots can no longer read or change anything in {name}.",
    disconnectUsers: "These bots lose it at once: {bots}.",
    disconnectNoUsers: "No bot uses it now.",
    disconnectConfirm: "Disconnect",
    disconnectKeep: "Keep connected",
    disconnectFailed: "Could not disconnect. {reason}",
    remove: "Remove connector",
    removeTitle: "Remove {name}?",
    removeBody: "It leaves the list. Add it again to use it later.",
    removeConfirm: "Remove",
    removeKeep: "Keep it",
    removeFailed: "Could not remove the connector. {reason}",
  },
  token: {
    label: "Personal access token",
    hint: "Make a token on {name}'s site with the access you want bots to have. KivoBot keeps it in your Mac's Keychain and never shows it again.",
    connect: "Connect with token",
    required: "Paste a token first.",
  },
  mac: {
    title: "macOS asks first",
    body: "The first time a bot uses {name}, macOS asks whether the program that started KivoBot may control {name}. That is usually Terminal, not KivoBot. Choose Allow.",
    later: "You can change it later in System Settings, Privacy & Security, Automation.",
  },
  tools: {
    title: "What bots can do",
    canRead: "Can read",
    canChange: "Can change",
    noneRead: "Nothing to read.",
    noneChange: "Nothing to change.",
    loading: "Loading tools",
    loadFailed: "Could not load the tools. {reason}",
    afterConnect: "{name} lists its tools once you connect.",
    unknownEffect:
      "{name} does not say whether this changes anything, so it is treated as a change.",
    levelLabel: "Level for {tool}",
    level: {
      always_allow: "Always allow",
      ask_first: "Ask first",
      blocked: "Blocked",
    },
    levelHelp: {
      always_allow: "Bots use it without asking.",
      ask_first: "A card asks you each time.",
      blocked: "Bots cannot use it.",
    },
    alwaysAsks: "Always asks first. Sending mail or a message cannot be set to Always allow.",
    saveFailed: "Could not save the level. {reason}",
  },
  custom: {
    title: "Add a custom connector",
    intro: "Connect any MCP server by its web address or by a command that starts it on this Mac.",
    warning:
      "Add only a server you trust. Your bots send it what they ask for, and what it answers reaches your bots.",
    name: "Name",
    namePlaceholder: "Team wiki",
    nameRequired: "Give the connector a name.",
    how: "How it connects",
    byUrl: "A web address",
    byCommand: "A command on this Mac",
    url: "Web address",
    urlPlaceholder: "https://example.com/mcp",
    urlInvalid:
      "Use a full address that starts with https://, or http:// for a server on this Mac.",
    urlCredential: "Put the token in the token field, not in the address.",
    token: "Token (optional)",
    tokenHint:
      "Sent to this server only. KivoBot keeps it in your Mac's Keychain and never shows it again.",
    command: "Command",
    commandPlaceholder: "npx my-mcp-server",
    commandRequired: "Type the command that starts the server.",
    add: "Add connector",
    failed: "Could not add the connector. {reason}",
  },
  card: {
    kind: "Connect an app",
    title: "{bot} asks to use {app}",
    titleNoBot: "A bot asks to use {app}",
    broken: "{app} needs you",
    details: "Details",
    unknownApp: "This app is not in the list.",
    openApps: "Open Apps",
  },
  botApps: {
    empty: "No apps connected yet.",
    open: "Open Apps",
    loading: "Loading apps",
    loadFailed: "Could not load the apps. {reason}",
    switchLabel: "{bot} may use {app}",
    broken: "Needs sign-in",
    reconnect: "Reconnect",
    saveFailed: "Could not save. {reason}",
  },
  commands: {
    open: "Apps",
    addCustom: "Add a custom connector",
    openApp: "App: {name}",
  },
  /** One entry per app id from the catalogue: what it does and three example requests. */
  catalog: {
    notes: {
      description:
        "Bots can search your notes, read one, make a new note, and add to an existing one.",
      example1: "Find my note about the trip and list what is left to book.",
      example2: "Make a note with today's meeting points.",
      example3: "Add milk and eggs to my shopping note.",
    },
    reminders: {
      description: "Bots can list your reminders, add new ones, and mark them done.",
      example1: "Remind me to call the bank on Friday at 10.",
      example2: "What reminders are due this week?",
      example3: "Mark the dentist reminder as done.",
    },
    calendar: {
      description:
        "Bots can read your events and add new ones. Changing or deleting an event asks you first.",
      example1: "What does my Tuesday look like?",
      example2: "Add lunch with Sam on Thursday at noon.",
      example3: "Find a free hour tomorrow afternoon.",
    },
    contacts: {
      description: "Bots can look up a person's details. Any change asks you first.",
      example1: "What is Priya's work email?",
      example2: "Find the phone number for the plumber.",
      example3: "Who in my contacts works at Acme?",
    },
    mail: {
      description:
        "Bots can search and read your mail and prepare drafts. Sending always asks you first.",
      example1: "Find the invoice from last month and tell me the total.",
      example2: "Draft a reply to Alex saying Thursday works.",
      example3: "List unread mail from my manager.",
    },
    messages: {
      description:
        "Bots can prepare and send a message to a person you name. Every send asks you first.",
      example1: "Text Sam that I am running ten minutes late.",
      example2: "Send Mum the address of the restaurant.",
      example3: "Tell Jordan the meeting moved to 3.",
    },
    notion: {
      description:
        "Bots can search your workspace, read pages, and create or update pages and comments.",
      example1: "Find the roadmap page and sum up what changed this week.",
      example2: "Create a page with notes from this chat.",
      example3: "Add a comment on the launch plan asking for a date.",
    },
    linear: {
      description: "Bots can search and read issues and projects, and create or update issues.",
      example1: "List my open issues sorted by priority.",
      example2: "File a bug for the login timeout with these steps.",
      example3: "Move the search issue to In Review.",
    },
    atlassian: {
      description: "Bots can search Jira issues and Confluence pages, and create or update them.",
      example1: "Find the Jira ticket about the billing export.",
      example2: "Sum up the onboarding page in Confluence.",
      example3: "Create a task for the design review next sprint.",
    },
    trello: {
      description: "Bots can read your boards and cards, and add or move cards.",
      example1: "What is in the Doing list on my team board?",
      example2: "Add a card for the newsletter draft.",
      example3: "Move the logo card to Done.",
    },
    canva: {
      description: "Bots can find your designs and start new ones from your words.",
      example1: "Find the poster I made last week.",
      example2: "Start a slide deck about our quarter.",
      example3: "List designs shared with me.",
    },
    supabase: {
      description: "Bots can look at your projects, tables, and logs, and run changes you allow.",
      example1: "List the tables in my main project.",
      example2: "Show errors in the logs from the last hour.",
      example3: "How many rows does the users table have?",
    },
    cloudflare: {
      description: "Bots can read your zones, Workers, and logs, and make changes you allow.",
      example1: "Which Workers did we deploy this week?",
      example2: "Show the DNS records for my domain.",
      example3: "Why is my Worker returning errors?",
    },
    sentry: {
      description: "Bots can read issues and events, and update an issue's status.",
      example1: "What are the top errors since yesterday's release?",
      example2: "Show the stack trace for the newest crash.",
      example3: "Mark the timeout issue as resolved.",
    },
    stripe: {
      description:
        "Bots can look up customers, payments, and subscriptions. Stripe ends a sign-in after 14 days.",
      example1: "How much did we take in this week?",
      example2: "Find the customer with this email.",
      example3: "List failed payments from yesterday.",
    },
    intercom: {
      description: "Bots can search conversations and contacts, and reply when you allow it.",
      example1: "Sum up today's open conversations.",
      example2: "Find what this customer asked last month.",
      example3: "Which questions came up most this week?",
    },
    zapier: {
      description:
        "Bots can run the actions you set up in Zapier, which reach thousands of other apps.",
      example1: "Add this lead to my sales sheet.",
      example2: "Post this update to the team channel.",
      example3: "Which Zapier actions can you run for me?",
    },
    airtable: {
      description: "Bots can read your bases and records, and add or change records.",
      example1: "List the tasks due this week from my planner base.",
      example2: "Add a row for the new supplier.",
      example3: "How many orders are marked late?",
    },
    monday: {
      description: "Bots can read your boards and items, and create or update items.",
      example1: "What is due on the marketing board this week?",
      example2: "Create an item for the website copy.",
      example3: "Set the launch item to Done.",
    },
    clickup: {
      description:
        "Bots can search tasks and docs, and create or update tasks. Your plan sets a daily limit.",
      example1: "List my tasks for today.",
      example2: "Create a task to review the contract.",
      example3: "What did the team finish yesterday?",
    },
    todoist: {
      description: "Bots can read your projects and tasks, and add or complete tasks.",
      example1: "What is on my list for today?",
      example2: "Add 'renew passport' for next Monday.",
      example3: "Complete the grocery task.",
    },
    github: {
      description:
        "Bots can read repositories, issues, and pull requests, and comment or open issues you allow.",
      example1: "List open pull requests waiting for my review.",
      example2: "Sum up the latest issues in the main repo.",
      example3: "Open an issue for the broken link on the docs page.",
    },
  },
  fallback: {
    example: "Ask a bot what it can do with {name}.",
  },
};

export default apps;

declare module "./en" {
  interface CopyBook {
    apps: typeof apps;
  }
}

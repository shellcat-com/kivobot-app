// Copy for search and history (M2, T38): the palette's search across chats and the
// History list in a bot's details.

const search = {
  shortcut: "Search all chats",
  command: "Search chats",
  palette: {
    title: "Search chats",
    group: "Chats",
    searchFor: "Search chats for “{text}”",
    searchTyped: "Search chats for the words you typed",
  },
  placeholder: "Search every chat",
  inputLabel: "Words to find",
  back: "Back to commands",
  hint: "Quotes find a phrase. Put - before a word to leave it out.",
  filters: "Filters",
  bot: {
    label: "Bot",
    all: "All bots",
  },
  kind: {
    label: "Kind",
    any: "Anything",
    mine: "Your messages",
    replies: "Bot replies",
    tools: "Tools",
    cards: "Cards",
    helpers: "Helpers",
    files: "File names",
  },
  when: {
    label: "Time",
    any: "Any time",
    today: "Today",
    week: "Past 7 days",
    month: "Past 30 days",
  },
  item: {
    user_message: "You",
    bot_message: "Reply",
    tool_call: "Tool",
    approval: "Approval",
    question: "Question",
    helper: "Helper",
    reasoning: "Thinking",
    plan: "Plan",
    note: "Note",
    limit_reached: "Spending limit",
    workflow_review: "Workflow review",
    page: "Page",
    progress: "Progress",
  },
  resultLabel: "{kind} in {bot}, {when}: {text}",
  searching: "Searching",
  empty: "Nothing found for “{text}”.",
  emptyFiltered: "Nothing found for “{text}” with these filters.",
  clearFilters: "Clear filters",
  failed: "Search did not work. {reason}",
  retry: "Try again",
  more: "Show more results",
  loadingMore: "Loading more",
  moreRetry: "Try loading more again",
  moreFailed: "Could not load more results. {reason}",
  ignored: "Only the first 12 words count. {n} more were left out.",
  count: "{n} results",
  countMore: "{n}+ results",
  indexing:
    "Still adding older messages to search ({percent}%). Some older results may be missing.",
  unknownBot: "A deleted bot",
  notFound:
    "That message is too far back to show in the chat. Export the chat in Settings, Data, to read it.",
  today: "Today",
  yesterday: "Yesterday",
  history: {
    title: "History",
    help: "Days with messages. Pick one to open the chat there.",
    loading: "Loading history",
    empty: "No messages yet.",
    failed: "Could not load the history. {reason}",
    retry: "Try again",
    messages: "{n} messages",
    oneMessage: "1 message",
    open: "Open the chat at {day}, {count}",
    showAll: "Show all {n} days",
    showFewer: "Show fewer days",
  },
};

export default search;

declare module "./en" {
  interface CopyBook {
    search: typeof search;
  }
}

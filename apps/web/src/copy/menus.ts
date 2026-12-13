// Copy for the bot menu, snooze, pause, copy, and undo (T24, master plan 4.19 and 8.10).

const menus = {
  label: "Actions for {name}",
  sheetTitle: "{name}",
  close: "Close",
  item: {
    newConversation: "New conversation",
    pin: "Pin",
    unpin: "Unpin",
    markUnread: "Mark unread",
    markRead: "Mark read",
    snooze: "Snooze",
    snoozeAgain: "Snooze again",
    pause: "Pause bot",
    resume: "Resume bot",
    handOff: "Hand off…",
    copy: "Copy",
    rename: "Rename…",
    changeAvatar: "Change avatar…",
    details: "Details",
    hide: "Hide bot",
    unhide: "Show bot",
    delete: "Delete…",
  },
  back: "Back",
  snooze: {
    oneHour: "In 1 hour",
    threeHours: "In 3 hours",
    evening: "This evening",
    tomorrow: "Tomorrow",
    nextWeek: "Next week",
    custom: "Custom…",
    wake: "Wake now",
    customTitle: "Snooze {name} until",
    field: "Date and time",
    fieldHint: "Type a time, such as “sat 9am” or “in 2 hours”",
    notUnderstood: "Try a time such as “sat 9am”, “tomorrow 8pm”, or “in 3 hours”",
    past: "Pick a time in the future",
    confirm: "Snooze",
    calendar: "Pick a day",
    previousMonth: "Previous month",
    nextMonth: "Next month",
    resolves: "Until {when}",
  },
  when: {
    today: "{time}",
    tomorrow: "Tomorrow, {time}",
    week: "{day}, {time}",
    later: "{date}, {time}",
  },
  copyItem: {
    chat: "Chat as Markdown",
    lastAnswer: "Last answer",
    link: "Link to this bot",
    folder: "Folder path",
    id: "Bot ID",
  },
  copied: {
    chat: "Copied the chat as Markdown",
    lastAnswer: "Copied the last answer",
    link: "Copied the link to {name}",
    folder: "Copied the folder path",
    id: "Copied the bot ID",
  },
  noAnswer: "{name} has not answered yet",
  couldNotCopy: "Could not copy: {reason}",
  couldNotDo: "Could not do that: {reason}",
  undo: "Undo",
  done: {
    unpinned: "Unpinned {name}",
    hidden: "Hid {name}",
    snoozed: "Snoozed {name} until {when}",
    paused: "Paused {name}",
    reset: "Started a new conversation with {name}",
  },
  mark: {
    paused: "Paused",
    pausedLabel: "Paused. Starts no new work",
    snoozed: "Snoozed until {when}",
    back: "Back from snooze",
  },
  snoozedGroup: "Snoozed",
  rename: {
    title: "Rename {name}",
    field: "Name",
    save: "Rename",
    empty: "Type a name",
    couldNotSave: "Could not rename: {reason}",
  },
  avatar: {
    title: "Change {name}’s avatar",
    save: "Save avatar",
    couldNotSave: "Could not save: {reason}",
  },
  note: {
    snoozeAgain: "Snooze again",
  },
  palette: {
    item: "{item}: {name}",
    snooze: "Snooze {name}: {preset}",
    copy: "Copy {item}: {name}",
  },
};

export default menus;

declare module "./en" {
  interface CopyBook {
    menus: typeof menus;
  }
}

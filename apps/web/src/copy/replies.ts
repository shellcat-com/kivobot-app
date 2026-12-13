// Copy for replies that read well (M2, T49): the document layout, note boxes, checklists,
// tables, the run footer, Try again, Show more, and the changed files list.

const replies = {
  callout: {
    note: "Note",
    tip: "Tip",
    important: "Important",
    warning: "Warning",
  },
  task: {
    done: "Done:",
    notDone: "Not done:",
  },
  table: "Table",
  code: {
    noLanguage: "Code",
  },
  footer: {
    // "Took", not "Worked": the time runs from start to end, and that includes any wait for
    // you to answer an approval or a question.
    took: "Took {time}",
    stopped: "Stopped after {time}",
    underSecond: "under 1 s",
    stoppedUnderSecond: "Stopped in under 1 s",
    tools: "{n} tools",
    tool: "1 tool",
    costUnderCent: "<$0.01",
    seconds: "{s} s",
    minutes: "{m} min {s} s",
    minutesOnly: "{m} min",
    hours: "{h} h {m} min",
    hoursOnly: "{h} h",
  },
  tryAgain: {
    label: "Try again",
    failed: "Could not try again. {reason}",
  },
  showMore: "Show more",
  showLess: "Show less",
  files: {
    title: "Changed files",
    more: "Show {n} more",
    open: "Open",
    openLabel: "Open {path}",
    reveal: "Show in Finder",
    revealLabel: "Show {path} in Finder",
    deleted: "Deleted",
    failed: "Could not open {path}. {reason}",
    offline: "KivoBot is offline.",
  },
};

export default replies;

declare module "./en" {
  interface CopyBook {
    replies: typeof replies;
  }
}

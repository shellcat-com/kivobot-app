// Copy for the bots' reply tools (M2, T52): reply style, choice questions, live progress,
// sources, charts, and web search.

const botTools = {
  replyStyle: {
    label: "Reply style",
    short: "Short",
    normal: "Normal",
    detailed: "Detailed",
    shortHelp: "The answer and the key detail, up to about 8 lines",
    normalHelp: "Answer first, then what you need to act",
    detailedHelp: "Full reasons, steps, and examples",
    freeModelNote:
      "Free models may give weaker answers for writing and planning. Claude Code or Codex will do better if you have them.",
  },
  chart: {
    invalid: "This chart could not be drawn: {reason}.",
    reason: {
      json: "the text is not valid JSON",
      object: "it must be one JSON object",
      type: 'type must be "bar" or "line"',
      title: "title must be text",
      titleLong: "the title is longer than {n} characters",
      unit: "unit must be text of up to {n} characters",
      labels: "x needs 1 to {n} labels",
      series: "series needs 1 to {n} entries",
      seriesName: "series {n} needs a name of up to 40 characters",
      values: 'series "{name}" needs {n} numbers, one for each label',
    },
    bar: "Bar chart",
    line: "Line chart",
    showTable: "Show as table",
    showChart: "Show as chart",
    labelColumn: "Label",
    unit: "Values in {unit}",
    csvLabel: "Table",
    csvRows: "Showing {shown} of {total} rows.",
    csvColumns: "Showing {shown} of {total} columns.",
  },
  question: {
    // The bot marks this option, not KivoBot: the label says whose view it is.
    recommended: "Bot's pick",
  },
  progress: {
    label: "Progress",
    step: "Step {step} of {total}",
    stepOnly: "Step {step}",
    done: "Finished {step} of {total} steps",
    doneStepOnly: "Finished after step {step}",
    doneNoCount: "Finished",
    stopped: "Stopped at step {step} of {total}",
    stoppedStepOnly: "Stopped at step {step}",
    stoppedNoCount: "Stopped",
  },
  sources: {
    label: "Sources",
    more: "+{n} more",
    moreLabel: "All {n} sources",
    opens: "{host}, opens in a new tab",
  },
  webSearch: {
    title: "Web search",
    nav: "Web search",
    help: "Bots whose program has no web tool of its own search and read pages through KivoBot.",
    service: "Search service",
    serviceTavily: "Tavily",
    serviceBasic: "Basic search (Wikipedia only)",
    freeTier:
      "Tavily's free plan gives 1,000 searches a month and needs no payment card. Without a key, bots search Wikipedia only.",
    addKey: "Add key",
    addKeyHelp:
      "Paste your Tavily key. KivoBot keeps it in your Mac's Keychain and never shows it again.",
    keyPlaceholder: "tvly-…",
    signUp: "Get a free key at tavily.com",
    save: "Save key",
    emptyKey: "Paste a key first.",
    key: "Key",
    keyHelp: "Saved in your Mac's Keychain.",
    remove: "Remove key",
    removeFailed: "Could not remove the key: {reason}",
    test: "Test search",
    testOffline: "This Mac is offline, so the test cannot run.",
    testFailed: "Could not run the test: {reason}",
    used: "Used this month",
    usedValue: "{used} of {limit}",
    limitReached:
      "This month's free searches are used up. Bots use basic search until next month starts.",
    offline: "This Mac is offline. Web search works again once it is back online.",
    loadFailed: "Could not load web search: {reason}",
    retry: "Try again",
  },
};

export default botTools;

declare module "./en" {
  interface CopyBook {
    botTools: typeof botTools;
  }
}

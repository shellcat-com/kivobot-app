// Copy for the Usage pane in Settings (M2, T35). The limit words come from yourMenu.ts.

const usagePane = {
  nav: "Usage",
  limits: "Limits",
  limitsHelp: "What each program last said about its plan's limits. It updates after a run.",
  chart: "Last 30 days",
  chartHelp: "Runs started each day, and the tokens they used.",
  runs: "Runs",
  tokens: "Tokens",
  show: "Show",
  showRuns: "Runs",
  showTokens: "Tokens",
  chartLabel: "{what} per day, last 30 days. The table below the chart has the same numbers.",
  dayRuns: "{day}: {runs}",
  dayTokens: "{day}: {tokens} tokens",
  tableCaption: "Runs and tokens per day",
  day: "Day",
  tokensIn: "Tokens in",
  tokensOut: "Tokens out",
  cost: "Cost",
  costUnknown: "—",
  atLeast: "at least {cost}",
  atLeastNote:
    "\u201cAt least\u201d: some runs didn't report a cost, so the real amount may be higher.",
  showTable: "Show as table",
  hideTable: "Hide table",
  perBot: "By bot",
  perBotHelp: "Last 30 days.",
  perProvider: "By program",
  perProviderHelp: "Last 30 days. Cost shows only when the program reports it.",
  bot: "Bot",
  provider: "Program",
  deletedBot: "A deleted bot",
  removedProvider: "A removed program",
  none: "No runs in the last 30 days.",
  total: "Total",
  loading: "Loading usage",
  failed: "Could not load usage. {reason}",
  retry: "Try again",
  peak: "Most: {value}",
};

export default usagePane;

declare module "./en" {
  interface CopyBook {
    usagePane: typeof usagePane;
  }
}

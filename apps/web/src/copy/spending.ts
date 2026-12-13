// Copy for spending limits (M2, T39): the limits in Settings → Usage and the card that holds
// a run.

const spending = {
  title: "Spending limits",
  help: "For providers billed per token. A limit stops new runs from starting; a run that is already working finishes. Days and months follow your time zone.",
  none: "No provider here bills per token. Plans and free models are not limited by cost; their own limits show above.",
  noCost: "A program that reports no cost is not limited.",
  overall: "All providers, per day",
  overallHelp: "Spent today: {spent}.",
  provider: "{name}",
  providerHelp: "Spent today: {spent}.",
  daily: "Per day",
  monthly: "Per month",
  dailyLabel: "{name}, limit per day in dollars",
  monthlyLabel: "{name}, limit per month in dollars",
  overallLabel: "Limit per day for all providers, in dollars",
  noLimit: "No limit",
  invalid: "Enter an amount above 0, or leave it empty for no limit.",
  saved: "Saved.",
  failed: "Could not save. {reason}",
  card: {
    title: "Spending limit reached",
    kind: "Spending limit",
    body: {
      provider_day: "{provider} has spent {spent} of its {limit} daily limit. This run waits.",
      provider_month: "{provider} has spent {spent} of its {limit} monthly limit. This run waits.",
      all_day:
        "Providers billed per token have spent {spent} of the {limit} daily limit. This run waits.",
    },
    note: "Limits stop new runs only. A run already working finishes.",
    raise: "Raise limit",
    runOnce: "Run once anyway",
    cancel: "Cancel",
    raised: "The limit was raised, so the run went on.",
    reset: "A new day or month began, so the run went on.",
    ranOnce: "You let this run go over the limit.",
    cancelled: "The run was cancelled.",
    failed: "Could not answer. {reason}",
    line: "Spending limit reached on {provider}",
  },
};

export default spending;

declare module "./en" {
  interface CopyBook {
    spending: typeof spending;
  }
}

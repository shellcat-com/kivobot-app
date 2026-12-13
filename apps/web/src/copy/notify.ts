// Copy for notifications and the Notifications pane in Settings (M2, T35).

const notify = {
  finished: "Finished",
  failed: "The run failed",
  failedWith: "The run failed: {reason}",
  question: "Has a question for you",
  approval: "Waits for your approval: {title}",
  approvalPlain: "Waits for your approval",
  test: {
    title: "KivoBot",
    body: "Notifications work. You'll hear from your bots here.",
  },
  pane: {
    nav: "Notifications",
    when: "Tell me when",
    whenHelp: "Only while you're not looking at that bot's chat.",
    finished: "A bot finishes",
    finishedHelp: "When a bot is done with what you asked.",
    needsYou: "A bot needs you",
    needsYouHelp: "A question or an approval is waiting.",
    failed: "A run fails",
    failedHelp: "When a run stops on an error.",
    test: "Send a test",
    testHelp: "Shows one notification now, to check that they come through.",
    testSend: "Send a test",
    testSent: "Sent. If nothing showed, check Focus and the notification settings on this Mac.",
    testBlocked: "Nothing was sent. Allow notifications for this page first.",
    browser: "This browser",
    permission: "Permission",
    granted: "Allowed. This browser can show notifications from KivoBot.",
    notAsked: "Not asked yet. The browser asks the first time you turn one on.",
    ask: "Allow notifications",
    denied: "Blocked. This browser won't show notifications from KivoBot.",
    deniedFix:
      "To fix it, click the icon at the left of the address bar, set Notifications to Allow, then reload the page.",
    unsupported:
      "This browser can't show notifications. The tab title still shows how many bots need you.",
    native: "KivoBot sends these through macOS. Change them in System Settings, Notifications.",
  },
};

export default notify;

declare module "./en" {
  interface CopyBook {
    notify: typeof notify;
  }
}

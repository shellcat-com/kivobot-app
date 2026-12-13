// Copy for a browser per bot (M2, T42): the Screen tab in a bot's details, the Browser pane
// in Settings, and the buttons of a site card.

const screen = {
  tab: "Screen",
  switch: "Let {name} use a browser",
  switchHelp:
    "Its own browser. Its sign-ins stay in KivoBot's data folder, apart from your own browser. A site it has not used asks you first.",
  offInSettings: "Browsers are off for every bot. Turn them on in Settings, under Browser.",
  openSettings: "Open Settings",
  unavailable:
    "There is no browser on this Mac for bots to use. KivoBot uses the Chromium that its browser tests keep, and it is not here.",
  view: {
    label: "{name}'s page",
    closed: "The browser is closed. It opens when {name} visits a page.",
    off: "Turn on the switch above to let {name} open pages.",
    starting: "Waiting for the page",
    window: "The sign-in window is open on your Mac. Close it there, or here, when you are done.",
    takenOver: "You have the page. Clicks and keys go to it.",
    takeOverHint: "Click the page to type into it.",
  },
  who: {
    bot: "{name} is using it",
    user: "You have it",
    window: "In its own window",
  },
  takeOver: "Take over",
  giveBack: "Give back",
  openWindow: "Sign in in a window",
  openWindowHelp: "Opens this browser in its own window, so you can sign in to a site yourself.",
  closeWindow: "Close the window",
  close: "Close browser",
  openCount: "{n} of {max} bot browsers open",
  failed: "Could not do that. {reason}",
  sites: {
    title: "Sites it may visit",
    help: "Added when you allow a site on a card. Remove one and it asks again.",
    empty: "None yet.",
    forget: "Remove {site}",
  },
  card: {
    allow: "Allow",
    deny: "Don't allow",
  },
  settings: {
    nav: "Browser",
    group: "A browser for each bot",
    title: "Bots can use a browser",
    help: "Each bot gets its own browser, which you can watch and take over in its Screen tab. Turn it on for each bot there too.",
    limits: "At most {max} open at once. Each closes after {minutes} idle minutes.",
    missing: "Not available: the Chromium that KivoBot's browser tests keep is not on this Mac.",
  },
  commands: {
    screen: "Screen",
  },
};

export default screen;

declare module "./en" {
  interface CopyBook {
    screen: typeof screen;
  }
}

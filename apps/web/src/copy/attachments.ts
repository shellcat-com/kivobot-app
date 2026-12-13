// Copy for attachments and snapshots (T37).

const attachments = {
  attach: "Attach files",
  attachFor: "Attach files to your message to {name}",
  snapshot: "Snapshot a window",
  snapshotHint: "Click a window to add a picture of it. Esc cancels.",
  snapshotWaiting: "Click a window on your Mac to snapshot it. Press Esc to cancel.",
  snapshotting: "Choosing a window",
  remove: "Remove {name}",
  uploading: "Attaching",
  attached: "{name} is attached",
  failed: "Not attached",
  dropHere: "Drop files to attach them to your message to {name}",
  imageAlt: "Picture you attached: {name}",
  openImage: "Open {name} larger",
  reveal: "Reveal in Finder",
  revealName: "Reveal {name} in Finder",
  revealFolder: "Show in file manager",
  revealFolderName: "Show {name} in file manager",
  download: "Download",
  downloadName: "Download {name}",
  close: "Close",
  couldNotReveal: "Could not show {name} in Finder.",
  couldNotRevealFolder: "Could not show {name} in the file manager.",
  inMessage: "{n} attachments",
  inMessageOne: "1 attachment",
  waitForUploads: "Wait until the files are attached.",
  problem: {
    too_big: "{name} is larger than 20 MB. Attach a smaller file.",
    too_many: "A message can carry 10 attachments. {n} were left out.",
    wrong_type:
      "{name} says it is a picture, but it is not a PNG, JPEG, GIF, or WebP. Attach it as a file, or save it as one of those.",
    folder: "{name} is a folder. Attach the files inside it instead.",
    not_found: "{name} could not be attached. Its bot is gone.",
    other: "Could not attach {name}. {reason}",
    snapshot: "Could not take the snapshot. {reason}",
    snapshotTimedOut: "No window was picked within 2 minutes, so the snapshot stopped. Try again.",
  },
  dismiss: "Dismiss",
  noAskOnce:
    "Ask once sends text only. Remove the attachments, or remove the Ask once chip to send them to {name}.",
  permission: {
    title: "KivoBot can't see your windows yet",
    body: "Turn on Screen Recording for the app that runs KivoBot in System Settings, then try the snapshot again. You may need to quit and reopen that app.",
    open: "Open System Settings",
    couldNotOpen:
      "Could not open System Settings. Open it yourself: Privacy and Security, then Screen Recording.",
  },
  size: {
    bytes: "{n} B",
    kb: "{n} KB",
    mb: "{n} MB",
  },
  palette: {
    snapshot: "Snapshot a window",
    attach: "Attach files",
  },
};

export default attachments;

declare module "./en" {
  interface CopyBook {
    attachments: typeof attachments;
  }
}

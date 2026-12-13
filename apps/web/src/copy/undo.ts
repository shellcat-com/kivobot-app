// Copy for Undo (M2, T39): the Undo notice, Recent changes in Settings → Data, and the
// file-changes note in a chat.

const undo = {
  notice: {
    undo: "Undo",
    undoLabel: "Undo: {title}",
    undone: "Undone: {title}",
    failed: "Could not undo. {reason}",
  },
  recent: {
    title: "Recent changes",
    help: "What you changed in KivoBot in the last 7 days. A bot's file changes are undone from its chat.",
    empty: "Nothing changed in the last 7 days.",
    loading: "Loading",
    failed: "Could not load recent changes. {reason}",
    retry: "Try again",
    undo: "Undo",
    undoLabel: "Undo: {title}",
    undone: "Undone",
    at: "{day}, {time}",
    today: "Today",
    yesterday: "Yesterday",
  },
  files: {
    undo: "Undo this run's file changes",
    redo: "Redo",
    undoneRun: "Undone.",
    redone: "Redone.",
    gone: "This checkpoint is no longer kept.",
    loading: "Checking",
    dialogUndo: "Undo this run's file changes",
    dialogRedo: "Redo this run's file changes",
    dialogHelp:
      "These files in {folder} change back. A copy of the files as they are now is saved first, so you can redo.",
    dialogHelpRedo: "These files in {folder} get the run's changes again.",
    nothing: "The files are already as they were. Nothing changes.",
    more: "And {n} more.",
    stale:
      "Changed since the run. Tick to change it back anyway; undo would replace your later edit.",
    staysAsIs: "Stays as it is",
    leftAlone: "Left alone",
    change: {
      restore: "Comes back",
      revert: "Changes back",
      remove: "Is removed",
    },
    confirmUndo: "Undo changes",
    confirmRedo: "Redo changes",
    cancel: "Cancel",
    close: "Close",
    failed: "Could not change the files. {reason}",
    previewFailed: "Could not read the files. {reason}",
  },
};

export default undo;

declare module "./en" {
  interface CopyBook {
    undo: typeof undo;
  }
}

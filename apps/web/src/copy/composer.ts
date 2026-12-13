// Copy for the message box (T47). Plain words, sentence case, no exclamation marks.

const composer = {
  placeholderPointer: "Message {name} · Enter to send, Shift+Enter for a new line",
  paste: {
    chips: "Pasted text",
    chip: "Pasted text · {count} characters",
    more: "More for paste {n}",
    putInMessage: "Put in message",
    attachAsFile: "Attach as a file",
    remove: "Remove paste {n}",
    discardAsk: "Discard changes?",
    keepEditing: "Keep editing",
    discard: "Discard changes",
    added: "Pasted text added as a chip, {count} characters",
    dialogTitle: "Pasted text",
    dialogLabel: "Pasted text, {count} characters",
    save: "Save",
    cancel: "Cancel",
    close: "Close",
  },
  overLimit: "This message is over 100,000 characters. Attach the long text as a file instead.",
};

export default composer;

declare module "./en" {
  interface CopyBook {
    composer: typeof composer;
  }
}

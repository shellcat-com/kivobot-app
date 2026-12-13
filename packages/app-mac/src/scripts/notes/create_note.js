// Notes: creates a note in a folder, or in the default folder.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(input) {
  const Notes = Application("Notes");
  let folder;
  if (input.folder) {
    const matches = Notes.folders.whose({ name: input.folder });
    if (matches.length === 0) problem("No folder in Notes has that name.");
    folder = matches[0];
  } else {
    folder = Notes.defaultAccount().defaultFolder();
  }
  const body = `<div><h1>${escapeHtml(input.title)}</h1></div>${input.text ? html(input.text) : ""}`;
  const note = Notes.Note({ body });
  folder.notes.push(note);
  return { id: text(note.id()), title: text(note.name()), folder: text(folder.name()) };
}

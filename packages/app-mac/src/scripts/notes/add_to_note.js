// Notes: adds text to the end of a note.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(input) {
  const Notes = Application("Notes");
  const note = Notes.notes.byId(input.id);
  if (!exists(note)) problem("No note has that id. Search again to get a current id.");
  if (note.passwordProtected()) problem("That note is locked. KivoBot cannot change locked notes.");
  note.body = text(note.body()) + html(input.text);
  return { id: text(note.id()), title: text(note.name()), modified: iso(note.modificationDate()) };
}

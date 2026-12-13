// Notes: reads one note as plain text. Reads only.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(input) {
  const Notes = Application("Notes");
  const note = Notes.notes.byId(input.id);
  if (!exists(note)) problem("No note has that id. Search again to get a current id.");
  if (note.passwordProtected()) problem("That note is locked. KivoBot cannot read locked notes.");
  const body = capped(note.plaintext(), 50000);
  return {
    id: text(note.id()),
    title: text(note.name()),
    folder: attempt(() => text(note.container().name()), ""),
    created: iso(note.creationDate()),
    modified: iso(note.modificationDate()),
    text: body.text,
    truncated: body.truncated,
  };
}

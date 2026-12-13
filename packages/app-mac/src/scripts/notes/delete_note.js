// Notes: deletes a note. Notes keeps it in Recently Deleted for 30 days.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(input) {
  const Notes = Application("Notes");
  const note = Notes.notes.byId(input.id);
  if (!exists(note)) problem("No note has that id. Search again to get a current id.");
  const title = text(note.name());
  note.delete();
  return { deleted: true, id: input.id, title };
}

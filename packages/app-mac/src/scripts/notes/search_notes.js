// Notes: finds notes whose title or text contains the query, newest first. Reads only.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(input) {
  const Notes = Application("Notes");
  const found = Notes.notes.whose({
    _or: [{ name: { _contains: input.query } }, { plaintext: { _contains: input.query } }],
  });
  const ids = found.id();
  const names = found.name();
  const modified = found.modificationDate();
  const order = ids.map((_id, i) => i);
  order.sort(
    (a, b) => (modified[b] ? modified[b].getTime() : 0) - (modified[a] ? modified[a].getTime() : 0),
  );
  const notes = order.slice(0, input.limit).map((i) => ({
    id: text(ids[i]),
    title: text(names[i]),
    folder: attempt(() => text(Notes.notes.byId(ids[i]).container().name()), ""),
    modified: iso(modified[i]),
  }));
  return { notes, more: ids.length > notes.length };
}

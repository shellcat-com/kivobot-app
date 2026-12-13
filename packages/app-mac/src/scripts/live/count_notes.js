// Live check only: counts the notes. Reads only.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(_input) {
  return { notes: Application("Notes").notes.length };
}

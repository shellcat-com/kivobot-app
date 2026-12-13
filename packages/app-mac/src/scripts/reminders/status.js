// Reminders: checks that KivoBot may control Reminders. Reads only.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(_input) {
  return { lists: Application("Reminders").lists.length };
}

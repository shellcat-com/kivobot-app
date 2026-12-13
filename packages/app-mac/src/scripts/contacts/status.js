// Contacts: checks that KivoBot may control Contacts. Reads only.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(_input) {
  return { groups: Application("Contacts").groups.length };
}

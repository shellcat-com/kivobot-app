// Notes: checks that KivoBot may control Notes. Reads only.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(_input) {
  return { accounts: Application("Notes").accounts.length };
}

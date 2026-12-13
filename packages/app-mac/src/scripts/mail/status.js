// Mail: checks that KivoBot may control Mail and that Mail has an account. Reads only.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(_input) {
  return { accounts: Application("Mail").accounts.length };
}

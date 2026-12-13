// Messages: checks that KivoBot may control Messages and that an account is on. Reads only.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(_input) {
  const accounts = Application("Messages").accounts();
  return { accounts: accounts.filter((a) => attempt(() => a.enabled(), false)).length };
}

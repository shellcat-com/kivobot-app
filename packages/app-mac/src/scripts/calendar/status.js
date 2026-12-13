// Calendar: checks that KivoBot may control Calendar. Reads only.
// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(_input) {
  return { calendars: Application("Calendar").calendars.length };
}

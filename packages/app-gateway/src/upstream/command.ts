// A custom connector's command (master plan 4.17) is one line the user typed. It is split
// into words here and started without a shell, so nothing in it is expanded or run twice.

/**
 * Splits a command line into words. Single quotes keep everything as typed. Double quotes
 * keep spaces, and a backslash inside them escapes `"` and `\`. Outside quotes a backslash
 * escapes the next character. Throws on an unclosed quote or an empty command.
 */
export function splitCommand(line: string): string[] {
  const words: string[] = [];
  let word = "";
  let inWord = false;
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i] as string;
    if (quote === "'") {
      if (ch === "'") quote = null;
      else word += ch;
      continue;
    }
    if (quote === '"') {
      if (ch === '"') quote = null;
      else if (ch === "\\" && (line[i + 1] === '"' || line[i + 1] === "\\")) word += line[++i];
      else word += ch;
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
      inWord = true;
    } else if (ch === "\\" && i + 1 < line.length) {
      word += line[++i];
      inWord = true;
    } else if (/\s/.test(ch)) {
      if (inWord) words.push(word);
      word = "";
      inWord = false;
    } else {
      word += ch;
      inWord = true;
    }
  }
  if (quote) throw new Error("The command has a quote that is not closed.");
  if (inWord) words.push(word);
  if (words.length === 0) throw new Error("The command is empty.");
  return words;
}

/** The variables a custom server gets. Nothing else from KivoBot's own environment passes. */
const PASSED_VARIABLES = ["PATH", "HOME", "USER", "LOGNAME", "SHELL", "TERM", "TMPDIR", "LANG"];

export function serverEnv(env: Record<string, string | undefined> = process.env) {
  const out: Record<string, string> = {};
  for (const key of PASSED_VARIABLES) {
    const value = env[key];
    if (value !== undefined) out[key] = value;
  }
  return out;
}

// Reads a unified diff into lines for the diff view.

export type DiffLineKind = "add" | "remove" | "context" | "hunk" | "file";

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  /** Line numbers in the old and new file, when known. */
  oldNo: number | null;
  newNo: number | null;
}

export interface ParsedDiff {
  file: string | null;
  lines: DiffLine[];
  added: number;
  removed: number;
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

export function parseDiff(diff: string): ParsedDiff {
  const lines: DiffLine[] = [];
  let file: string | null = null;
  let oldNo = 0;
  let newNo = 0;
  let added = 0;
  let removed = 0;
  for (const raw of diff.replace(/\r\n/g, "\n").split("\n")) {
    if (raw.startsWith("+++ ") || raw.startsWith("--- ")) {
      const name = raw
        .slice(4)
        .replace(/^[ab]\//, "")
        .trim();
      if (raw.startsWith("+++ ") && name !== "/dev/null") file = name;
      if (raw.startsWith("--- ") && file === null && name !== "/dev/null") file = name;
      continue;
    }
    if (raw.startsWith("diff ") || raw.startsWith("index ")) continue;
    const hunk = HUNK.exec(raw);
    if (hunk) {
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[2]);
      lines.push({ kind: "hunk", text: raw, oldNo: null, newNo: null });
      continue;
    }
    if (raw.startsWith("+")) {
      added++;
      lines.push({ kind: "add", text: raw.slice(1), oldNo: null, newNo: newNo++ });
    } else if (raw.startsWith("-")) {
      removed++;
      lines.push({ kind: "remove", text: raw.slice(1), oldNo: oldNo++, newNo: null });
    } else if (raw.startsWith("\\")) {
      lines.push({ kind: "context", text: raw, oldNo: null, newNo: null });
    } else {
      if (raw === "" && lines.length === 0) continue;
      lines.push({ kind: "context", text: raw.slice(1), oldNo: oldNo++, newNo: newNo++ });
    }
  }
  while (lines.at(-1)?.kind === "context" && lines.at(-1)?.text === "") lines.pop();
  return { file, lines, added, removed };
}

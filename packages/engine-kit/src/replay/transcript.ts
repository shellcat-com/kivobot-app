// The transcript format under tests/fixtures/transcripts: one JSON object per line.
//   t    milliseconds since the first line
//   dir  "in" for a message from the engine, "out" for one KivoBot sent, "note" for a remark
//   msg  the message exactly as it crossed the wire, after redaction
import { readFileSync } from "node:fs";
import { createLineSplitter } from "../process/lines";

export type TranscriptDir = "in" | "out" | "note";

export interface TranscriptLine {
  t: number;
  dir: TranscriptDir;
  msg: unknown;
}

export function parseTranscript(text: string): TranscriptLine[] {
  const splitter = createLineSplitter();
  const raw = [...splitter.push(text), ...splitter.end()];
  const lines: TranscriptLine[] = [];
  raw.forEach((line, index) => {
    if (line.trim() === "") return;
    let value: unknown;
    try {
      value = JSON.parse(line);
    } catch {
      throw new Error(`transcript line ${index + 1} is not JSON`);
    }
    if (!isTranscriptLine(value))
      throw new Error(`transcript line ${index + 1} has no t, dir, and msg`);
    lines.push(value);
  });
  return lines;
}

export function loadTranscript(path: string): TranscriptLine[] {
  return parseTranscript(readFileSync(path, "utf8"));
}

export function formatTranscript(lines: TranscriptLine[]): string {
  return lines
    .map((line) => JSON.stringify(line))
    .join("\n")
    .concat(lines.length > 0 ? "\n" : "");
}

function isTranscriptLine(value: unknown): value is TranscriptLine {
  if (typeof value !== "object" || value === null) return false;
  const v = value as Record<string, unknown>;
  return (
    typeof v.t === "number" && (v.dir === "in" || v.dir === "out" || v.dir === "note") && "msg" in v
  );
}

// Records what crosses an engine's wire, for a new fixture.
import { writeFileSync } from "node:fs";
import { type RedactOptions, redactValue } from "./redact";
import { formatTranscript, type TranscriptDir, type TranscriptLine } from "./transcript";

export interface TranscriptRecorder {
  record(dir: TranscriptDir, msg: unknown): void;
  /** The lines so far, redacted, with t counted from the first line. */
  lines(): TranscriptLine[];
  /** Writes the redacted lines to `path`. */
  save(path: string): void;
}

export interface RecorderOptions extends RedactOptions {
  /** Milliseconds now. Tests pass a fake clock. */
  now?: () => number;
}

export function createRecorder(options: RecorderOptions = {}): TranscriptRecorder {
  const now = options.now ?? (() => performance.now());
  const raw: Array<{ at: number; dir: TranscriptDir; msg: unknown }> = [];
  const lines = (): TranscriptLine[] => {
    const t0 = raw[0]?.at ?? 0;
    return raw.map((r) => ({
      t: Math.round(r.at - t0),
      dir: r.dir,
      msg: redactValue(r.msg, options),
    }));
  };
  return {
    record(dir, msg) {
      // Copy now, so a later change to the object does not change the record.
      raw.push({ at: now(), dir, msg: structuredClone(msg) });
    },
    lines,
    save(path) {
      writeFileSync(path, formatTranscript(lines()));
    },
  };
}

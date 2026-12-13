// Plays a recorded transcript through an adapter's mapper and returns the EngineEvent list.
// Each adapter keeps its mapping from native messages to EngineEvent in one file (master plan
// 4.4, rule 6); its replay tests call this with that mapper.
import type { EngineEvent } from "../types";
import { loadTranscript, type TranscriptDir, type TranscriptLine } from "./transcript";

/**
 * Maps one native message to zero or more events. A mapper may keep state between calls,
 * such as open tool calls. `flush`, when given, runs after the last line.
 */
export type ReplayMapper =
  | ((msg: unknown, line: TranscriptLine) => EngineEvent | EngineEvent[] | null | undefined)
  | {
      map(msg: unknown, line: TranscriptLine): EngineEvent | EngineEvent[] | null | undefined;
      flush?(): EngineEvent[];
    };

export interface ReplayOptions {
  /** Which lines reach the mapper. Default: only "in", what the engine sent. */
  dirs?: TranscriptDir[];
}

/** `fixture` is a transcript path or lines already loaded. */
export function replay(
  fixture: string | TranscriptLine[],
  mapper: ReplayMapper,
  options: ReplayOptions = {},
): EngineEvent[] {
  const lines = typeof fixture === "string" ? loadTranscript(fixture) : fixture;
  const dirs = new Set<TranscriptDir>(options.dirs ?? ["in"]);
  const map = typeof mapper === "function" ? mapper : mapper.map.bind(mapper);
  const events: EngineEvent[] = [];
  for (const line of lines) {
    if (!dirs.has(line.dir)) continue;
    const out = map(line.msg, line);
    if (out === null || out === undefined) continue;
    if (Array.isArray(out)) events.push(...out);
    else events.push(out);
  }
  if (typeof mapper !== "function" && mapper.flush) events.push(...mapper.flush());
  return events;
}

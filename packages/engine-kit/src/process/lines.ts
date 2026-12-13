// Splits a byte stream into lines on "\n" only.
//
// JSON-RPC engines write one JSON value per line. A JSON string may hold U+2028 or U+2029,
// which some line readers treat as line breaks. This reader does not: only the byte 0x0A
// ends a line. A trailing "\r" is kept, since JSON.parse ignores it.
//
// A line longer than the cap is dropped and reported, so one runaway line cannot use up
// memory. Reading goes on with the next line.

/** The longest line kept: 8 MB, counted in UTF-16 code units of the decoded text. */
export const MAX_LINE_LENGTH = 8 * 1024 * 1024;

export class LineTooLongError extends Error {
  /** `length` is how much of the line had arrived when it was dropped. */
  constructor(
    readonly length: number,
    readonly limit: number,
  ) {
    super(`line too long: ${length} characters or more, the limit is ${limit}`);
    this.name = "LineTooLongError";
  }
}

export interface LineSplitterOptions {
  /** Default MAX_LINE_LENGTH. */
  maxLineLength?: number;
  /** Called once for each dropped line. The splitter then goes on with the next line. */
  onLineTooLong?: (error: LineTooLongError) => void;
}

export interface LineSplitter {
  /** Feeds a chunk. Returns the lines it completed, without their "\n". */
  push(chunk: Uint8Array | string): string[];
  /** Returns the last line if the stream ended without a "\n", else nothing. */
  end(): string[];
  /** How many lines were dropped for being too long. */
  readonly dropped: number;
}

export function createLineSplitter(options: LineSplitterOptions = {}): LineSplitter {
  const limit = options.maxLineLength ?? MAX_LINE_LENGTH;
  const decoder = new TextDecoder();
  let buffer = "";
  // True while the rest of a dropped line is still arriving.
  let skipping = false;
  let dropped = 0;
  const drop = (length: number): void => {
    dropped += 1;
    options.onLineTooLong?.(new LineTooLongError(length, limit));
  };
  const take = (): string[] => {
    const lines: string[] = [];
    let start = 0;
    for (;;) {
      const index = buffer.indexOf("\n", start);
      if (index < 0) break;
      if (skipping) skipping = false;
      else if (index - start > limit) drop(index - start);
      else lines.push(buffer.slice(start, index));
      start = index + 1;
    }
    buffer = buffer.slice(start);
    if (!skipping && buffer.length > limit) {
      skipping = true;
      drop(buffer.length);
    }
    if (skipping) buffer = "";
    return lines;
  };
  return {
    push(chunk) {
      buffer += typeof chunk === "string" ? chunk : decoder.decode(chunk, { stream: true });
      return take();
    },
    end() {
      buffer += decoder.decode();
      const lines = take();
      if (buffer.length > 0) lines.push(buffer);
      buffer = "";
      skipping = false;
      return lines;
    },
    get dropped() {
      return dropped;
    },
  };
}

/**
 * Reads a stream to its end and yields each line. Empty lines are yielded too. A line over
 * the cap is not yielded; `onLineTooLong` hears about it.
 */
export async function* readLines(
  stream: ReadableStream<Uint8Array> | AsyncIterable<Uint8Array>,
  options: LineSplitterOptions = {},
): AsyncGenerator<string> {
  const splitter = createLineSplitter(options);
  for await (const chunk of stream as AsyncIterable<Uint8Array>) {
    yield* splitter.push(chunk);
  }
  yield* splitter.end();
}

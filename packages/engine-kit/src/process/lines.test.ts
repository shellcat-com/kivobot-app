import { describe, expect, test } from "bun:test";
import { createLineSplitter, type LineTooLongError, MAX_LINE_LENGTH, readLines } from "./lines";

const enc = new TextEncoder();

describe("createLineSplitter", () => {
  test("joins a line that arrives in several chunks", () => {
    const s = createLineSplitter();
    expect(s.push('{"a":')).toEqual([]);
    expect(s.push("1}\n{")).toEqual(['{"a":1}']);
    expect(s.push('"b":2}\n')).toEqual(['{"b":2}']);
    expect(s.end()).toEqual([]);
  });

  test("does not split on U+2028 or U+2029 inside a JSON string", () => {
    const value = { text: "one two three" };
    const raw = JSON.stringify(value);
    // JSON.stringify leaves U+2028 as a raw character, so the line really holds it.
    expect(raw.includes(" ")).toBe(true);
    const s = createLineSplitter();
    const lines = [...s.push(enc.encode(`${raw}\n`)), ...s.end()];
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "")).toEqual(value);
  });

  test("keeps a multi-byte character that is cut across two chunks", () => {
    const bytes = enc.encode("café   \u{1F600}\n");
    const s = createLineSplitter();
    const out: string[] = [];
    for (const b of bytes) out.push(...s.push(new Uint8Array([b])));
    expect(out).toEqual(["café   \u{1F600}"]);
  });

  test("returns the last line when the stream ends without a newline", () => {
    const s = createLineSplitter();
    expect(s.push("a\nb")).toEqual(["a"]);
    expect(s.end()).toEqual(["b"]);
  });

  test("keeps empty lines and a trailing carriage return", () => {
    const s = createLineSplitter();
    expect(s.push("a\r\n\nb\n")).toEqual(["a\r", "", "b"]);
  });
});

describe("line cap", () => {
  test("the default cap is 8 MB", () => {
    expect(MAX_LINE_LENGTH).toBe(8 * 1024 * 1024);
    const errors: LineTooLongError[] = [];
    const s = createLineSplitter({ onLineTooLong: (e) => errors.push(e) });
    const chunk = "y".repeat(1024 * 1024);
    const out: string[] = [...s.push("first\n")];
    for (let i = 0; i < 9; i++) out.push(...s.push(chunk));
    out.push(...s.push("\nlast\n"), ...s.end());
    expect(out).toEqual(["first", "last"]);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.limit).toBe(MAX_LINE_LENGTH);
    expect(s.dropped).toBe(1);
  });

  test("keeps a line of exactly the cap and drops a longer one", () => {
    const errors: LineTooLongError[] = [];
    const s = createLineSplitter({ maxLineLength: 4, onLineTooLong: (e) => errors.push(e) });
    expect(s.push("abcd\nabcde\nok\n")).toEqual(["abcd", "ok"]);
    expect(errors.map((e) => e.length)).toEqual([5]);
    expect(errors[0]?.name).toBe("LineTooLongError");
  });

  test("drops a long line that arrives in pieces, without holding it, and reports it once", () => {
    const errors: LineTooLongError[] = [];
    const s = createLineSplitter({ maxLineLength: 4, onLineTooLong: (e) => errors.push(e) });
    expect(s.push("a\nxxx")).toEqual(["a"]);
    expect(s.push("xxx")).toEqual([]);
    expect(s.push("xxxxxxxxx")).toEqual([]);
    expect(s.push("tail\nb\nc")).toEqual(["b"]);
    expect(s.end()).toEqual(["c"]);
    expect(errors).toHaveLength(1);
  });

  test("drops a long last line that has no newline", () => {
    const s = createLineSplitter({ maxLineLength: 4 });
    expect(s.push("a\nxxxxxxxx")).toEqual(["a"]);
    expect(s.end()).toEqual([]);
    expect(s.dropped).toBe(1);
  });
});

describe("readLines", () => {
  test("reports a line over the cap and goes on with the next line", async () => {
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        for (const chunk of ["one\ntoo ", "long for the cap\ntwo", "\n"])
          c.enqueue(enc.encode(chunk));
        c.close();
      },
    });
    const errors: LineTooLongError[] = [];
    const lines: string[] = [];
    const options = { maxLineLength: 8, onLineTooLong: (e: LineTooLongError) => errors.push(e) };
    for await (const line of readLines(stream, options)) lines.push(line);
    expect(lines).toEqual(["one", "two"]);
    expect(errors).toHaveLength(1);
  });

  test("reads a ReadableStream fed in partial chunks", async () => {
    const chunks = ['{"id":1,', '"t":"x y"}\n{"id"', ":2}\n", '{"id":3}'];
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        for (const chunk of chunks) c.enqueue(enc.encode(chunk));
        c.close();
      },
    });
    const lines: string[] = [];
    for await (const line of readLines(stream)) lines.push(line);
    expect(lines.map((l) => JSON.parse(l).id)).toEqual([1, 2, 3]);
    expect(JSON.parse(lines[0] ?? "").t).toBe("x y");
  });
});

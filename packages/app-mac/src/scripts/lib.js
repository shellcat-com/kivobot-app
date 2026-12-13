// biome-ignore-all lint/correctness/noUnusedVariables: the tool scripts and osascript use these.
// Shared helpers for KivoBot's Mac app scripts (JavaScript for Automation).
// KivoBot runs, on standard input of `osascript -l JavaScript -`: this file, then one line
// `var KIVO_INPUT_JSON = "<the input as JSON>";`, then one tool script that defines
// `main(input)`. The input line is a single string literal made with JSON.stringify, so a
// bot's values are data and never code, and they never show in the process list.
//
// The script prints one JSON object:
//   { "result": {...} }      the tool worked
//   { "problem": "..." }     the tool found a problem it can explain, such as a missing item
//   { "failure": {...} }     an Apple event failed: its number and message

function Problem(message) {
  this.message = message;
}

/** Stops the tool with a message for the bot. */
function problem(message) {
  throw new Problem(message);
}

/** A date as local ISO 8601 with its offset, such as 2026-05-04T14:30:00+02:00. Null stays null. */
function iso(date) {
  if (!date || typeof date.getTime !== "function" || Number.isNaN(date.getTime())) return null;
  const pad = (n) => String(Math.abs(n)).padStart(2, "0");
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${pad(Math.trunc(offset / 60))}:${pad(offset % 60)}`
  );
}

/** A value as text. Missing values (null, undefined, Apple's "missing value") become "". */
function text(value) {
  return value === null || value === undefined ? "" : String(value);
}

/** Text, or null when empty. */
function orNull(value) {
  const t = text(value);
  return t === "" ? null : t;
}

/** Text with the characters that mean something in HTML escaped. */
function escapeHtml(plain) {
  return String(plain)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Plain text as HTML for Notes: special characters escaped, each line a div. */
function html(plain) {
  return escapeHtml(plain)
    .split(/\r\n|\r|\n/)
    .map((line) => `<div>${line === "" ? "<br>" : line}</div>`)
    .join("");
}

/** Long text cut to a limit, and whether it was cut. */
function capped(value, limit) {
  const t = text(value);
  return t.length > limit
    ? { text: t.slice(0, limit), truncated: true }
    : { text: t, truncated: false };
}

/** Calls a getter. Returns the fallback when the app has no value for it. */
function attempt(getter, fallback) {
  try {
    const value = getter();
    return value === undefined ? fallback : value;
  } catch (_error) {
    return fallback;
  }
}

/** Whether an object the app returned still exists. */
function exists(specifier) {
  try {
    return specifier.exists();
  } catch (_error) {
    return false;
  }
}

function run(_argv) {
  let input;
  try {
    input = JSON.parse(KIVO_INPUT_JSON);
  } catch (_error) {
    return JSON.stringify({ failure: { number: null, message: "The input was not valid JSON." } });
  }
  try {
    return JSON.stringify({ result: main(input) });
  } catch (error) {
    if (error instanceof Problem) return JSON.stringify({ problem: error.message });
    const number = error && typeof error.errorNumber === "number" ? error.errorNumber : null;
    const message = error?.message ? String(error.message) : String(error);
    return JSON.stringify({ failure: { number, message } });
  }
}

/**
 * Calendar: whether the event repeats. Refuses span "this" for a repeating event, because
 * Calendar's scripting reaches only the whole series, and checks that a single event is on
 * the day the bot named.
 */
function wholeSeriesOnly(event, input, verb) {
  const repeats = text(attempt(() => event.recurrence(), "")) !== "";
  if (repeats && input.span !== "all") {
    problem(
      `This is a repeating event. Through AppleScript, KivoBot can only ${verb} every repeat at once. Ask the user, then use span "all" to ${verb} every repeat.`,
    );
  }
  if (!repeats && event.startDate().toDateString() !== new Date(input.occurrence).toDateString()) {
    problem("That calendar has no event with that id on that day. List events again.");
  }
  return repeats;
}

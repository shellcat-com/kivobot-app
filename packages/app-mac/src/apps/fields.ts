// Field builders shared by the Mac apps' tool schemas.

import { nullable, type Schema } from "../schema";

/** Text a bot must give, with a length limit. */
export function text(description: string, maxLength: number): Schema {
  return { type: "string", description, minLength: 1, maxLength };
}

/** Text that may be empty, such as notes on an event. */
export function optionalText(description: string, maxLength: number): Schema {
  return { type: "string", description, maxLength };
}

/** An id an earlier tool call returned. */
export function id(description: string): Schema {
  return { type: "string", description, minLength: 1, maxLength: 500 };
}

/** A date, or a date and time. */
export function date(description: string): Schema {
  return {
    type: "string",
    format: "date-time",
    maxLength: 40,
    description: `${description} A date (2026-05-04) or a date and time (2026-05-04T14:30). Without an offset it is local time on this Mac.`,
  };
}

/** How many results to return. */
export function limit(fallback: number, max: number): Schema {
  return {
    type: "integer",
    description: `How many to return. Default ${fallback}, at most ${max}.`,
    minimum: 1,
    maximum: max,
    default: fallback,
  };
}

export function flag(description: string, fallback?: boolean): Schema {
  return fallback === undefined
    ? { type: "boolean", description }
    : { type: "boolean", description, default: fallback };
}

/** A list of email addresses. */
export function addresses(description: string, minItems: number): Schema {
  return {
    type: "array",
    description,
    items: { type: "string", format: "email", maxLength: 254 },
    minItems,
    maxItems: 20,
    ...(minItems === 0 ? { default: [] } : {}),
  };
}

// ---- output ----

export const out = {
  string: { type: "string" } as Schema,
  stringOrNull: nullable({ type: "string" }),
  boolean: { type: "boolean" } as Schema,
  integer: { type: "integer" } as Schema,
  strings: { type: "array", items: { type: "string" } } as Schema,
  list(items: Schema): Schema {
    return { type: "array", items };
  },
};

/** The problem when `end` is not after `start`, or null. */
export function endAfterStart(start: unknown, end: unknown): string | null {
  if (typeof start !== "string" || typeof end !== "string") return null;
  return Date.parse(end) > Date.parse(start) ? null : "end must be after start.";
}

// The small part of JSON Schema that the Mac tools use, and a strict checker for it.
// The same object is the tool's input schema the gateway shows and the rule the provider
// checks, so the two never drift apart.

import type { JsonSchema } from "@kivobot/app-gateway";

export type Schema =
  | {
      type: "string";
      description?: string;
      minLength?: number;
      maxLength?: number;
      enum?: readonly string[];
      default?: string;
      pattern?: string;
      format?: "date-time" | "email";
    }
  | {
      type: "integer";
      description?: string;
      minimum?: number;
      maximum?: number;
      default?: number;
    }
  | { type: "number"; description?: string }
  | { type: "boolean"; description?: string; default?: boolean }
  | { type: "null" }
  | {
      type: "array";
      description?: string;
      items: Schema;
      minItems?: number;
      maxItems?: number;
      default?: readonly unknown[];
    }
  | ObjectSchema
  | { anyOf: readonly Schema[]; description?: string };

export interface ObjectSchema {
  type: "object";
  description?: string;
  properties: Record<string, Schema>;
  required: readonly string[];
  additionalProperties: false;
}

/** An object schema that refuses unknown fields. */
export function object(properties: Record<string, Schema>, required: string[] = []): ObjectSchema {
  return { type: "object", properties, required, additionalProperties: false };
}

/** A value that may be null. */
export function nullable(schema: Schema): Schema {
  return { anyOf: [schema, { type: "null" }] };
}

/** The schema as the plain JSON object the gateway passes on. */
export function toJsonSchema(schema: Schema): JsonSchema {
  return JSON.parse(JSON.stringify(schema)) as JsonSchema;
}

// A date, or a date and time, with an optional offset. A date and time with no offset is
// local time on this Mac.
const DATE_TIME = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?$/;
const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+$/;

/**
 * Checks a value against a schema. Returns the first problem as a short sentence that names
 * the field but never quotes the value, or null when the value fits.
 */
export function check(schema: Schema, value: unknown, path = "input"): string | null {
  if ("anyOf" in schema) {
    for (const option of schema.anyOf) if (check(option, value, path) === null) return null;
    return `${path} has the wrong type.`;
  }
  switch (schema.type) {
    case "null":
      return value === null ? null : `${path} must be null.`;
    case "boolean":
      return typeof value === "boolean" ? null : `${path} must be true or false.`;
    case "number":
      return typeof value === "number" && Number.isFinite(value)
        ? null
        : `${path} must be a number.`;
    case "integer": {
      if (typeof value !== "number" || !Number.isInteger(value)) {
        return `${path} must be a whole number.`;
      }
      if (schema.minimum !== undefined && value < schema.minimum) {
        return `${path} must be at least ${schema.minimum}.`;
      }
      if (schema.maximum !== undefined && value > schema.maximum) {
        return `${path} must be at most ${schema.maximum}.`;
      }
      return null;
    }
    case "string": {
      if (typeof value !== "string") return `${path} must be text.`;
      if (schema.minLength !== undefined && value.length < schema.minLength) {
        return schema.minLength === 1
          ? `${path} must not be empty.`
          : `${path} must be at least ${schema.minLength} characters.`;
      }
      if (schema.maxLength !== undefined && value.length > schema.maxLength) {
        return `${path} must be at most ${schema.maxLength} characters.`;
      }
      if (schema.enum && !schema.enum.includes(value)) {
        return `${path} must be one of: ${schema.enum.join(", ")}.`;
      }
      if (schema.pattern && !new RegExp(schema.pattern).test(value)) {
        return `${path} is not in the expected form.`;
      }
      if (schema.format === "date-time") {
        if (!DATE_TIME.test(value) || Number.isNaN(Date.parse(localDateTime(value)))) {
          return `${path} must be a date like 2026-05-04 or a date and time like 2026-05-04T14:30.`;
        }
      }
      if (schema.format === "email" && !EMAIL.test(value)) {
        return `${path} must be an email address.`;
      }
      return null;
    }
    case "array": {
      if (!Array.isArray(value)) return `${path} must be a list.`;
      if (schema.minItems !== undefined && value.length < schema.minItems) {
        return `${path} must have at least ${schema.minItems} item${schema.minItems === 1 ? "" : "s"}.`;
      }
      if (schema.maxItems !== undefined && value.length > schema.maxItems) {
        return `${path} must have at most ${schema.maxItems} items.`;
      }
      for (const [index, item] of value.entries()) {
        const problem = check(schema.items, item, `${path}[${index}]`);
        if (problem) return problem;
      }
      return null;
    }
    case "object": {
      if (typeof value !== "object" || value === null || Array.isArray(value)) {
        return `${path} must be an object.`;
      }
      const record = value as Record<string, unknown>;
      for (const key of Object.keys(record)) {
        if (!(key in schema.properties)) {
          return `${path} has a field the tool does not take: ${key.slice(0, 40)}.`;
        }
      }
      for (const key of schema.required) {
        if (record[key] === undefined)
          return `${path === "input" ? key : `${path}.${key}`} is required.`;
      }
      for (const [key, property] of Object.entries(schema.properties)) {
        if (record[key] === undefined) continue;
        const problem = check(property, record[key], path === "input" ? key : `${path}.${key}`);
        if (problem) return problem;
      }
      return null;
    }
  }
}

/** The input with each missing field that has a default filled in. */
export function withDefaults(
  schema: ObjectSchema,
  input: Record<string, unknown>,
): Record<string, unknown> {
  const out = { ...input };
  for (const [key, property] of Object.entries(schema.properties)) {
    if (out[key] !== undefined) continue;
    if ("default" in property && property.default !== undefined) {
      out[key] = Array.isArray(property.default) ? [...property.default] : property.default;
    }
  }
  return out;
}

/**
 * A date with no time becomes local midnight. JavaScript reads `2026-05-04` as midnight UTC,
 * which is the wrong day for anyone west of Greenwich.
 */
export function localDateTime(value: string): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value;
}

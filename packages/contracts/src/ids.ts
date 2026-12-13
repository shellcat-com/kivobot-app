import { z } from "zod";

/**
 * An id. The app makes ULIDs for bots, runs, items, and the like. Template ids, app ids,
 * and preset ids are plain words such as "developer" or "notion", so this accepts both.
 * Letters, digits, and `. _ : -` only. That keeps out an email address, a path, and spaces.
 */
export const IdSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:-]*$/, "an id holds letters, digits, and . _ : - only");
export type Id = z.infer<typeof IdSchema>;

/** A time on the wire: an ISO 8601 string in UTC, as `Date.prototype.toISOString` writes it. */
export const IsoTimeSchema = z.iso.datetime();
export type IsoTime = z.infer<typeof IsoTimeSchema>;

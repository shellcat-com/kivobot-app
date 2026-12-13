import { monotonicFactory } from "ulid";

const ulid = monotonicFactory();

/**
 * A new ULID. Ids made in one process sort in the order they were made, even within
 * one millisecond.
 */
export function newId(now?: number): string {
  return ulid(now);
}

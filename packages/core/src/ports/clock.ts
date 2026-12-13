/** A timer handle. Opaque to callers. */
export type TimerId = number;

/**
 * Time for core. The daemon passes the system clock. Tests pass `FakeClock` from
 * `@kivobot/core/clock`, so every timeout and watchdog can be tested without waiting.
 */
export interface Clock {
  /** Milliseconds since the epoch. */
  now(): number;
  setTimeout(fn: () => void, ms: number): TimerId;
  clearTimeout(id: TimerId): void;
}

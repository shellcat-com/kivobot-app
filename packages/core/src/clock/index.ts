export { FakeClock } from "./fake-clock";
export { systemClock } from "./system-clock";
export function isoAt(ms: number): string {
  return new Date(ms).toISOString();
}

// The dev flag that swaps the parts of the daemon that are not built yet for fixture data.
// Open the dev app with `?fixtures=1` (or `?fixtures=states` for the other connection
// states) to turn it on. It stays on in this browser until `?fixtures=0`.
// It never turns on in a production build.

export type FixtureScenario = "default" | "states";

const KEY = "kivobot.fixtures";

function isDevBuild(): boolean {
  if (typeof __KIVOBOT_VITE__ === "undefined") return false;
  return (import.meta as { env?: { DEV?: unknown } }).env?.DEV === true;
}

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

/** The fixture scenario in use, or null when fixtures are off. */
export function fixtureScenario(): FixtureScenario | null {
  if (!isDevBuild()) return null;
  const store = storage();
  const param = new URLSearchParams(globalThis.location?.search ?? "").get("fixtures");
  if (param !== null) {
    if (param === "0" || param === "off") store?.removeItem(KEY);
    else store?.setItem(KEY, param === "states" ? "states" : "default");
  }
  const saved = store?.getItem(KEY);
  return saved === "states" ? "states" : saved === "default" ? "default" : null;
}

export function fixturesOn(): boolean {
  return fixtureScenario() !== null;
}

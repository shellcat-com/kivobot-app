import type { RpcMethod, RpcParams, RpcResult } from "@kivobot/contracts";
import { call } from "../../../client/rpc";
import { RequestError } from "../../../client/socket";
import { fixturesOn } from "../../../fixtures/flag";

// Where the Apps screens' requests go. Every request goes to the daemon first. Until the
// apps gateway (T19) merges, `apps.*` answers `not_implemented`. With the dev fixture flag on
// (`?fixtures=1`, see src/fixtures/flag.ts) those requests are answered from fixture data
// instead. Once the daemon answers, the fixtures are never used. The fixture data loads only
// when it is used, so it is not part of the page's main bundle.

const fixtures = () => import("./fixtures");

let override: boolean | null = null;

export function appsFixtureMode(): boolean {
  return override ?? fixturesOn();
}

/** For tests: force fixtures on or off. `null` goes back to the dev flag. */
export function setAppsFixtureMode(on: boolean | null): void {
  override = on;
}

export function errorCode(error: unknown): string {
  return error instanceof RequestError ? error.error.code : String(error);
}

/** A reason a person can read: the daemon's message, or the error's text. */
export function errorText(error: unknown): string {
  if (error instanceof RequestError) return error.error.message || error.error.code;
  return error instanceof Error ? error.message : String(error);
}

const FORCE_KEY = "kivobot.fixtures.apps";

/**
 * Dev only: `?fixtures=1&appsFixtures=force` answers `apps.*` from fixtures even when the
 * daemon has the gateway, so a test never signs in to a real service. `appsFixtures=0` ends
 * it, and so does turning the fixture flag off (`?fixtures=0`). It needs the fixture flag,
 * which never turns on in a production build.
 */
export function forcedFixtures(): boolean {
  if (override !== null) return false;
  if (!fixturesOn()) {
    try {
      globalThis.localStorage?.removeItem(FORCE_KEY);
    } catch {
      // No storage: nothing to forget.
    }
    return false;
  }
  const param = new URLSearchParams(globalThis.location?.search ?? "").get("appsFixtures");
  try {
    if (param === "force") globalThis.localStorage?.setItem(FORCE_KEY, "force");
    else if (param === "0") globalThis.localStorage?.removeItem(FORCE_KEY);
    return globalThis.localStorage?.getItem(FORCE_KEY) === "force";
  } catch {
    return param === "force";
  }
}

/** True once the page has fallen back to fixtures, so later calls skip the daemon. */
let usingFixtures = forcedFixtures();

export function appsUseFixtures(): boolean {
  return usingFixtures;
}

/** `call`, with the fixture answer when the daemon has not built the method yet. */
export async function appsCall<M extends RpcMethod>(
  method: M,
  params: RpcParams<M>,
): Promise<RpcResult<M>> {
  if (usingFixtures && appsFixtureMode()) {
    const { fixtureAppsCall, isAppsFixtureMethod } = await fixtures();
    if (isAppsFixtureMethod(method)) {
      return fixtureAppsCall(method, params as never) as Promise<RpcResult<M>>;
    }
  }
  try {
    return await call(method, params);
  } catch (error) {
    if (errorCode(error) === "not_implemented" && appsFixtureMode()) {
      const { fixtureAppsCall, isAppsFixtureMethod } = await fixtures();
      if (isAppsFixtureMethod(method)) {
        usingFixtures = true;
        return fixtureAppsCall(method, params as never) as Promise<RpcResult<M>>;
      }
    }
    throw error;
  }
}

/** For tests. */
export function resetAppsSource(): void {
  usingFixtures = false;
  override = null;
}

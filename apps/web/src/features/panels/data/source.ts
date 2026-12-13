import type { RpcMethod, RpcParams, RpcResult } from "@kivobot/contracts";
import { call } from "../../../client/rpc";
import { RequestError } from "../../../client/socket";
import { fixturesOn } from "../../../fixtures/flag";
import { type FixtureMethod, fixtureCall, isFixtureMethod } from "./fixtures";

// Where the panel's requests go. Every request goes to the daemon first. While routines,
// memory, and the team log are not built yet (T11, T12), the daemon answers
// `not_implemented`. With the dev fixture flag on (`?fixtures=1`, see src/fixtures/flag.ts),
// those requests are answered from fixture data instead. Once the daemon answers, the
// fixtures are never used, so the same code works before and after those tasks merge.

let override: boolean | null = null;

/** The fixture flag. Tests set it with `setFixtureMode`. */
export function fixtureMode(): boolean {
  return override ?? fixturesOn();
}

/** For tests: force fixtures on or off. `null` goes back to the dev flag. */
export function setFixtureMode(on: boolean | null): void {
  override = on;
}

export function isNotImplemented(error: unknown): boolean {
  return error instanceof RequestError && error.error.code === "not_implemented";
}

/** `call`, with the fixture answer when the daemon has not built the method yet. */
export async function panelCall<M extends RpcMethod>(
  method: M,
  params: RpcParams<M>,
): Promise<RpcResult<M>> {
  try {
    return await call(method, params);
  } catch (error) {
    if (isNotImplemented(error) && fixtureMode() && isFixtureMethod(method)) {
      return fixtureCall(method as FixtureMethod, params as never) as RpcResult<M>;
    }
    throw error;
  }
}

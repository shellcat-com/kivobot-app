import type { ErrorCode } from "@kivobot/contracts";

/**
 * An error with a code from the RPC table (master plan 6.2). The daemon sends the code and
 * the message to the web app, so the message is plain words for the user.
 */
export class CoreError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "CoreError";
  }
}

export const notFound = (what: string) => new CoreError("not_found", `${what} was not found.`);

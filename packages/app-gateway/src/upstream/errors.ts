import {
  InsufficientScopeError,
  OAuthError,
  ProtocolError,
  SdkError,
  SdkErrorCode,
  SdkHttpError,
  UnauthorizedError,
} from "@modelcontextprotocol/client";
import { AppGatewayError } from "../types";

/**
 * Why a request to an app failed.
 * - `auth`: the sign-in or token was refused. The user must reconnect.
 * - `network`: the link is gone or the server cannot be reached. KivoBot reconnects.
 * - `timeout`: the server did not answer in time.
 * - `refused`: the server answered with an error.
 */
export type FailureKind = "auth" | "network" | "timeout" | "refused";

/** Thrown when an app needs the user to sign in, so no request is made without a sign-in. */
export class SignInRequired extends Error {
  constructor() {
    super("The app needs a sign-in.");
    this.name = "SignInRequired";
  }
}

export function classifyFailure(error: unknown): FailureKind {
  // The SDK may wrap an error KivoBot threw, such as a refused address, in its own.
  const own = gatewayErrorIn(error);
  if (own) error = own;
  if (error instanceof AppGatewayError) {
    if (error.code === "needs_reconnect") return "auth";
    if (error.code === "timeout") return "timeout";
    if (error.code === "unreachable") return "network";
    return "refused";
  }
  if (error instanceof SignInRequired) return "auth";
  if (error instanceof UnauthorizedError || error instanceof InsufficientScopeError) return "auth";
  if (error instanceof OAuthError) return "auth";
  if (error instanceof SdkHttpError) {
    if (error.status === 401 || error.status === 403) return "auth";
    // A 404 on a stateful server means the session it knew is gone, such as after a restart.
    if (error.status === 404 || error.status >= 500) return "network";
    return "refused";
  }
  if (error instanceof SdkError) {
    switch (error.code) {
      case SdkErrorCode.RequestTimeout:
        return "timeout";
      case SdkErrorCode.ClientHttpAuthentication:
      case SdkErrorCode.ClientHttpForbidden:
        return "auth";
      case SdkErrorCode.ConnectionClosed:
      case SdkErrorCode.NotConnected:
      case SdkErrorCode.SendFailed:
      case SdkErrorCode.EraNegotiationFailed:
      case SdkErrorCode.ClientHttpFailedToOpenStream:
        return "network";
      default:
        return "refused";
    }
  }
  if (error instanceof ProtocolError) return "refused";
  // Anything else, such as a refused TCP connection or a DNS failure, is the network.
  return "network";
}

/** The first `AppGatewayError` in the error or its causes, or null. */
export function gatewayErrorIn(error: unknown): AppGatewayError | null {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current; depth++) {
    if (current instanceof AppGatewayError) return current;
    current = (current as { cause?: unknown }).cause;
  }
  return null;
}

/** A short, safe description of an error for the log: its class and code, never its text. */
export function errorKind(error: unknown): string {
  if (error instanceof SdkError) return `${error.name}:${error.code}`;
  if (error instanceof OAuthError) return `OAuthError:${error.code}`;
  if (error instanceof ProtocolError) return `ProtocolError:${error.code}`;
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" || typeof code === "number"
      ? `${error.name}:${code}`
      : error.name;
  }
  return typeof error;
}

/** The server's own words for a refused request, cut short. Shown to the bot, never stored. */
export function refusalText(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const text = raw.replace(/\s+/g, " ").trim();
  return text.length > 300 ? `${text.slice(0, 300)}…` : text;
}

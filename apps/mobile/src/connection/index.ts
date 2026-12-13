import { type KivoSocket, startSync } from "@kivobot/client/client";
import { daemonOrigin, daemonSocketUrl, type FetchLike } from "../pairing";
import { activeHostOf, type SavedHost } from "../storage";

// Connects @kivobot/client to a paired desktop kivobotd over WSS using the native bearer
// token and Origin header required by the phone listener.

export type MobileWebSocketFactory = (url: string, headers: Record<string, string>) => WebSocket;

/**
 * Default WebSocket factory for React Native and Bun: passes Authorization and Origin
 * headers on the upgrade handshake so the phone listener validates both session and origin.
 */
export function defaultMobileWebSocket(url: string, headers: Record<string, string>): WebSocket {
  // React Native's WebSocket and Bun's WebSocket accept headers in the 3rd constructor arg.
  const NativeWebSocket = WebSocket as unknown as new (
    url: string,
    protocols?: string | string[],
    options?: { headers?: Record<string, string> },
  ) => WebSocket;
  return new NativeWebSocket(url, undefined, { headers });
}

export interface MobileConnectionOptions {
  host: SavedHost;
  fetchImpl?: FetchLike;
  createWebSocket?: MobileWebSocketFactory;
  onProtocolMismatch?: (expected: number, received: number) => void;
}

export function connectMobileDaemon(options: MobileConnectionOptions): KivoSocket {
  const host = activeHostOf(options.host);
  const origin = daemonOrigin(host, options.host.port);
  const wsUrl = daemonSocketUrl(host, options.host.port);
  const headers: Record<string, string> = {
    authorization: `Bearer ${options.host.token}`,
    origin,
  };
  const wsFactory = options.createWebSocket ?? defaultMobileWebSocket;
  const doFetch = options.fetchImpl ?? fetch;

  return startSync({
    url: wsUrl,
    onProtocolMismatch: options.onProtocolMismatch,
    socketOptions: {
      healthzUrl: `${origin}/healthz`,
      fetch: (input, init) =>
        doFetch(input, {
          ...init,
          headers: {
            ...(init?.headers as Record<string, string> | undefined),
            authorization: headers.authorization ?? "",
          },
        }),
      createWebSocket: (url) => wsFactory(url, headers),
    },
  });
}

import type { Connection } from "@kivobot/contracts";
import type { EngineAdapter } from "@kivobot/engine-kit";

/**
 * Finds the adapter for a connection. The daemon builds it in `apps/daemon/src/engines.ts`.
 * An adapter may serve several connections, such as the ACP adapter with one per preset.
 */
export interface AdapterRegistry {
  adapterFor(connection: Connection): EngineAdapter | null;
}

/** What a session needs from the daemon besides the adapter. */
export interface SessionSupport {
  /**
   * A token for the session's MCP calls (master plan 4.7). The daemon keeps it in memory.
   * Never log it.
   */
  issueToken(botId: string, sessionId: string, scope: "bot" | "helper"): string;
  revokeToken(token: string): void;
  /** The `/mcp` address and the stdio bridge command for engines without HTTP MCP. */
  mcp(): { url: string; bridgeCommand: string[] };
  /** The environment for the engine process, with API-key variables removed. */
  engineEnv(connection: Connection): Record<string, string>;
}

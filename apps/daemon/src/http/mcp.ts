import { type BotToolsServer, createBotToolsServer } from "@kivobot/bot-tools";
import type { Runtime } from "@kivobot/core";
import { createTeamBus, type TeamBus } from "@kivobot/core/team";
import type { TokenIssuer } from "../tokens";

// The /mcp route (master plan 4.7): KivoBot's MCP server for bots, with the team bus, memory,
// and the user channel behind it. server.ts serves /mcp with Bun's idle timeout off, so a
// call can be held for 4 minutes (research/spike-results.md, Q4).

export interface McpRoute {
  bus: TeamBus & { start(): void };
  server: BotToolsServer;
  handle(req: Request): Promise<Response>;
  /** Revokes a session token and closes the MCP sessions it opened. */
  revoke(token: string): void;
  close(): Promise<void>;
}

export function createMcpRoute(
  runtime: Runtime,
  tokens: TokenIssuer,
  options: { dataDir: string; origin: () => string | null },
): McpRoute {
  const bus = createTeamBus(runtime, { dataDir: options.dataDir });
  const server = createBotToolsServer({ runtime, tokens, bus }, { origin: options.origin });
  return {
    bus,
    server,
    handle: (req) => server.handle(req),
    revoke(token) {
      tokens.revoke(token);
      server.dropToken(token);
    },
    async close() {
      await server.close();
      bus.close();
    },
  };
}

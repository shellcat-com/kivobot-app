// Finds the names of the user's own MCP servers, so a bot thread can turn each one off.
//
// The listing runs in its own short-lived app-server, never in a bot's. Listing makes Codex
// connect to those servers, and a bot's app-server must not start them at all.

import { type Observer, withAppServer } from "./app-server";
import type { ListMcpServerStatusParams } from "./generated/v2/ListMcpServerStatusParams";
import type { ListMcpServerStatusResponse } from "./generated/v2/ListMcpServerStatusResponse";
import { KIVOBOT_SERVER } from "./thread-config";

export interface DiscoverOptions {
  /** The program and any arguments before `app-server`. */
  command: string[];
  cwd: string;
  env: Record<string, string | undefined>;
  observe?: Observer;
  requestTimeoutMs?: number;
}

export async function discoverUserServers(options: DiscoverOptions): Promise<string[]> {
  return withAppServer(options, async (rpc) => {
    const names: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 20; page++) {
      const params: ListMcpServerStatusParams = { detail: "toolsAndAuthOnly", cursor };
      const res: ListMcpServerStatusResponse = await rpc.request("mcpServerStatus/list", params);
      // Plugin servers go away with the plugins feature. The session checks that they did.
      for (const row of res.data)
        if (!row.pluginId && row.name !== KIVOBOT_SERVER) names.push(row.name);
      cursor = res.nextCursor;
      if (!cursor) break;
    }
    return names;
  });
}

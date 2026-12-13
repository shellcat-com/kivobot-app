// @kivobot/bot-tools/testing: an MCP client from the official SDK, as an engine would use
// it, for tests and the tool-list evidence. Keep SSE keep-alive on when the client and the
// server share one Bun process (research/spike-results.md, Q4).

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export interface ToolsClient {
  client: Client;
  listTools(): Promise<Array<{ name: string; description?: string; inputSchema: unknown }>>;
  call(name: string, args?: Record<string, unknown>): Promise<{ text: string; isError: boolean }>;
  close(): Promise<void>;
}

/** Connects to /mcp with a session token. */
export async function connectTools(url: string, token: string): Promise<ToolsClient> {
  const client = new Client({ name: "kivobot-test-client", version: "1.0.0" });
  const transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  await client.connect(transport);
  return {
    client,
    async listTools() {
      return (await client.listTools()).tools;
    },
    async call(name, args = {}) {
      const result = await client.callTool({ name, arguments: args }, undefined, {
        timeout: 330_000,
      });
      const content = (result.content ?? []) as Array<{ type: string; text?: string }>;
      return {
        text: content.map((c) => c.text ?? "").join("\n"),
        isError: result.isError === true,
      };
    },
    async close() {
      await Promise.race([
        transport.terminateSession().catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 1_000)),
      ]);
      await client.close().catch(() => {});
    },
  };
}

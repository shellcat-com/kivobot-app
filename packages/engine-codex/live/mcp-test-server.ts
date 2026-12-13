// A tiny stand-in for KivoBot's MCP server, for the live smoke test only.
// Streamable HTTP with JSON responses, a bearer check, and one tool: `ping`.

export const PING_REPLY = "pong-5521";

export interface McpTestServer {
  url: string;
  calls: string[];
  /** Requests that came without the right bearer token. */
  refused: number;
  stop(): void;
}

type Rpc = { id?: number | string; method?: string; params?: { protocolVersion?: string } };

export function startMcpTestServer(port: number, token: string): McpTestServer {
  const calls: string[] = [];
  let refused = 0;
  const answer = (msg: Rpc): unknown => {
    switch (msg.method) {
      case "initialize":
        return {
          protocolVersion: msg.params?.protocolVersion ?? "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "kivobot", version: "0.0.0-test" },
        };
      case "tools/list":
        return {
          tools: [
            {
              name: "ping",
              description: "Returns a code word. Test tool.",
              inputSchema: { type: "object", properties: {} },
            },
          ],
        };
      case "tools/call":
        calls.push("ping");
        return { content: [{ type: "text", text: PING_REPLY }] };
      default:
        return {};
    }
  };
  const server = Bun.serve({
    port,
    hostname: "127.0.0.1",
    idleTimeout: 0,
    async fetch(req) {
      if (new URL(req.url).pathname !== "/mcp") return new Response("not found", { status: 404 });
      if (req.headers.get("authorization") !== `Bearer ${token}`) {
        refused += 1;
        return new Response("unauthorized", { status: 401 });
      }
      if (req.method === "DELETE") return new Response(null, { status: 200 });
      if (req.method !== "POST") return new Response(null, { status: 405 });
      const body = (await req.json()) as Rpc | Rpc[];
      const messages = Array.isArray(body) ? body : [body];
      const replies = messages
        .filter((m) => m.id !== undefined && m.method !== undefined)
        .map((m) => ({ jsonrpc: "2.0", id: m.id, result: answer(m) }));
      if (replies.length === 0) return new Response(null, { status: 202 });
      return Response.json(Array.isArray(body) ? replies : replies[0], {
        headers: { "mcp-session-id": "live-smoke" },
      });
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}/mcp`,
    calls,
    get refused() {
      return refused;
    },
    stop: () => server.stop(true),
  };
}

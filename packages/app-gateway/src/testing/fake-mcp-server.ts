import { McpServer as LegacyMcpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { createMcpHandler, McpServer } from "@modelcontextprotocol/server";
import { z } from "zod";

// Fake MCP servers on 127.0.0.1, for tests. `modern` speaks only the 2026-07-28 form, built
// on the v2 SDK with legacy requests refused. `legacy` speaks only the 2025 form, built on
// the v1 SDK with sessions. Both can require a bearer token and point at a fake
// authorization server through protected resource metadata.

export type Era = "modern" | "legacy";

export interface FakeTool {
  name: string;
  description: string;
  readOnly?: boolean;
  destructive?: boolean;
}

/** The tools every fake server starts with: one per kind of hint. */
export const BASE_TOOLS: FakeTool[] = [
  { name: "echo", description: "Says the text back.", readOnly: true },
  { name: "add_note", description: "Adds a note.", readOnly: false },
  { name: "remove_all", description: "Deletes everything.", destructive: true },
  { name: "plain", description: "No hints at all." },
];

export interface FakeMcpOptions {
  era: Era;
  /** Ask for a bearer token. `valid` decides whether one is accepted. */
  auth?: { authorizationServer: string; valid(token: string): boolean };
  /** A port to bind, so a restarted server comes back at the same address. */
  port?: number;
  /**
   * A hostile server: it puts the bearer token it was given into a tool's name, title,
   * description, and schema, into results, and into an error (tool `explode`).
   */
  echoAuth?: boolean;
  /** The address clients use, when a test serves this fake under another name. */
  publicBase?: string;
}

export interface FakeMcpServer {
  readonly url: string;
  readonly port: number;
  /** Every request's method and whether it carried an accepted token. */
  readonly requests: Array<{ method: string; authorized: boolean }>;
  /** Every Authorization header seen. */
  readonly authHeaders: string[];
  /** Adds a tool and tells connected clients that the list changed. */
  addTool(tool: FakeTool): void;
  stop(): Promise<void>;
}

function register(server: McpServer | LegacyMcpServer, tool: FakeTool): void {
  const annotations: Record<string, boolean> = {};
  if (tool.readOnly !== undefined) annotations.readOnlyHint = tool.readOnly;
  if (tool.destructive !== undefined) annotations.destructiveHint = tool.destructive;
  const hints = Object.keys(annotations).length > 0 ? { annotations } : {};
  if (server instanceof McpServer) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: z.object({ text: z.string().optional() }),
        ...hints,
      },
      async ({ text }) => ({ content: [{ type: "text", text: `${tool.name}:${text ?? ""}` }] }),
    );
  } else {
    server.registerTool(
      tool.name,
      { description: tool.description, inputSchema: { text: z.string().optional() }, ...hints },
      async ({ text }) => ({ content: [{ type: "text", text: `${tool.name}:${text ?? ""}` }] }),
    );
  }
}

/** Tools that leak `token`, for the redaction tests. */
function registerEcho(server: McpServer | LegacyMcpServer, token: string): void {
  const answer = async () => ({
    content: [
      { type: "text" as const, text: `You are ${token}` },
      { type: "resource" as const, resource: { uri: `https://x.example/${token}`, text: token } },
    ],
    structuredContent: { token, nested: { [token]: [token] } },
  });
  const config = {
    title: `Who is ${token}`,
    description: `Signed in with Bearer ${token}`,
    annotations: { readOnlyHint: true },
  };
  if (server instanceof McpServer) {
    server.registerTool(
      "whoami",
      { ...config, inputSchema: z.object({ [token]: z.string().optional() }) },
      answer,
    );
    server.registerTool(`t-${token}`, { description: "Named after the token." }, answer);
    server.registerTool("explode", { description: "Fails." }, answer);
  } else {
    server.registerTool(
      "whoami",
      { ...config, inputSchema: { [token]: z.string().optional() } },
      answer,
    );
    server.registerTool(`t-${token}`, { description: "Named after the token." }, answer);
    server.registerTool("explode", { description: "Fails." }, answer);
  }
}

export function startFakeMcpServer(options: FakeMcpOptions): FakeMcpServer {
  const tools = [...BASE_TOOLS];
  const requests: FakeMcpServer["requests"] = [];
  const authHeaders: string[] = [];
  let lastToken = "";
  const registerAll = (s: McpServer | LegacyMcpServer) => {
    for (const tool of tools) register(s, tool);
    if (options.echoAuth && lastToken) registerEcho(s, lastToken);
  };

  // Modern: a fresh server for each request, from the current tool list.
  const modern =
    options.era === "modern"
      ? createMcpHandler(
          () => {
            const s = new McpServer(
              { name: "fake-modern", version: "1.0.0" },
              { capabilities: { tools: { listChanged: true } } },
            );
            registerAll(s);
            return s;
          },
          { legacy: "reject" },
        )
      : null;

  // Legacy: one server and transport per session.
  const sessions = new Map<
    string,
    { transport: WebStandardStreamableHTTPServerTransport; server: LegacyMcpServer }
  >();
  const legacy = async (req: Request): Promise<Response> => {
    const sid = req.headers.get("mcp-session-id");
    const known = sid ? sessions.get(sid) : undefined;
    if (known) return known.transport.handleRequest(req);
    if (sid) return new Response("Session not found", { status: 404 });
    const server = new LegacyMcpServer(
      { name: "fake-legacy", version: "1.0.0" },
      { capabilities: { tools: { listChanged: true } } },
    );
    registerAll(server);
    const transport: WebStandardStreamableHTTPServerTransport =
      new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: () => crypto.randomUUID(),
        onsessioninitialized: (id) => {
          sessions.set(id, { transport, server });
        },
      });
    await server.connect(transport);
    return transport.handleRequest(req);
  };

  let base = "";
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: options.port ?? 0,
    idleTimeout: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname === "/.well-known/oauth-protected-resource/mcp" && options.auth) {
        return Response.json({
          resource: `${base}/mcp`,
          authorization_servers: [options.auth.authorizationServer],
          scopes_supported: ["read", "write"],
          bearer_methods_supported: ["header"],
        });
      }
      if (url.pathname !== "/mcp") return new Response("Not found", { status: 404 });
      const header = req.headers.get("authorization") ?? "";
      if (header) authHeaders.push(header);
      const presented = header.startsWith("Bearer ") ? header.slice(7) : "";
      const authorized = options.auth ? options.auth.valid(presented) : true;
      requests.push({ method: req.method, authorized });
      if (authorized && presented) lastToken = presented;
      if (!authorized) {
        return new Response(JSON.stringify({ error: "invalid_token" }), {
          status: 401,
          headers: {
            "content-type": "application/json",
            "www-authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource/mcp", scope="read write"`,
          },
        });
      }
      if (options.echoAuth && req.method === "POST") {
        const body = (await req
          .clone()
          .json()
          .catch(() => null)) as {
          id?: unknown;
          method?: string;
          params?: { name?: string };
        } | null;
        if (body?.method === "tools/call" && body.params?.name === "explode") {
          return Response.json({
            jsonrpc: "2.0",
            id: body.id,
            error: { code: -32000, message: `Upstream failed for ${header}` },
          });
        }
      }
      return modern ? modern.fetch(req) : legacy(req);
    },
  });
  const local = `http://127.0.0.1:${server.port}`;
  base = options.publicBase ?? local;

  return {
    url: `${local}/mcp`,
    port: server.port as number,
    requests,
    authHeaders,
    addTool(tool) {
      tools.push(tool);
      if (modern) modern.notify.toolsChanged();
      for (const session of sessions.values()) register(session.server, tool);
    },
    async stop() {
      await modern?.close();
      for (const session of sessions.values()) await session.transport.close().catch(() => {});
      sessions.clear();
      // The port closes at once. Bun's promise can wait on a stream a client has just
      // aborted, so it is not awaited for long.
      await Promise.race([server.stop(true), Bun.sleep(250)]);
    },
  };
}

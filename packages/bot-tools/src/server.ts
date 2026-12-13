import { CoreError } from "@kivobot/core";
import type { RunRecord } from "@kivobot/core/ports";
import { ACTIVE_STATUSES } from "@kivobot/core/runs";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import {
  CallToolRequestSchema,
  type CallToolResult,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { TOOL_GROUPS } from "./tools";
import { capResult, inputError, plainError } from "./tools/quality";
import type { BotToolsServices, TokenInfo, ToolDef, ToolGroup } from "./tools/types";

// KivoBot's MCP server, named `kivobot`, on Streamable HTTP at /mcp (master plan 4.7).
//
// - Every request needs a bearer token from the daemon's issuer. A revoked token is refused,
//   and the MCP sessions it opened are closed.
// - An MCP session belongs to the token that opened it. A request for it with another token is
//   refused as if the session did not exist.
// - The tools a session lists and may call are the groups whose scopes include the token's.
//   A `helper` token lists none and can call none.
// - A call belongs to the token's bot and to the run that is active on the token's session.
//
// The daemon must serve /mcp with Bun's idle timeout off (`server.timeout(req, 0)`), or Bun
// cuts a held call after about 10 seconds (research/spike-results.md, Q4).

export const SERVER_NAME = "kivobot";
const SERVER_VERSION = "0.1.0";
/** MCP sessions one token may keep open. The oldest is closed past this. */
const SESSIONS_PER_TOKEN = 8;
/** How long one transport may take to close at shutdown. */
const CLOSE_LIMIT_MS = 2_000;

const INSTRUCTIONS =
  "KivoBot's own tools: your teammates, your memory, and the user. A tool that waits returns within 4 minutes; if it says the answer will come later, finish your turn.";

export interface BotToolsServer {
  /** Answers one HTTP request to /mcp. */
  handle(req: Request): Promise<Response>;
  /** Closes the MCP sessions a token opened. Call it when the token is revoked. */
  dropToken(token: string): void;
  /** The tools a token of this scope sees, as tools/list returns them. */
  listTools(scope: TokenInfo["scope"]): Tool[];
  /** Open MCP sessions, for tests and diagnostics. */
  sessionCount(): number;
  close(): Promise<void>;
}

interface Session {
  token: string;
  transport: WebStandardStreamableHTTPServerTransport;
  openedAt: number;
}

export interface BotToolsServerOptions {
  /** The tool groups. Default: `TOOL_GROUPS`. */
  groups?: readonly ToolGroup[];
  /** The daemon's own origin. A request with another Origin header is refused. */
  origin?: () => string | null;
}

export function createBotToolsServer(
  services: BotToolsServices,
  options: BotToolsServerOptions = {},
): BotToolsServer {
  const groups = options.groups ?? TOOL_GROUPS;
  const sessions = new Map<string, Session>();
  const log = services.runtime.log;

  const visible = (scope: TokenInfo["scope"]): ToolDef[] =>
    groups.filter((g) => g.scopes.includes(scope)).flatMap((g) => g.tools);

  const describe = (tool: ToolDef): Tool => ({
    name: tool.name,
    title: tool.title,
    description: tool.description,
    inputSchema: inputSchemaOf(tool),
    annotations: { title: tool.title, ...tool.annotations },
  });

  const closeSession = (id: string) => {
    const session = sessions.get(id);
    if (!session) return;
    sessions.delete(id);
    void session.transport.close().catch(() => {});
  };

  /** A new MCP server for one session, bound to its token. */
  const makeServer = (token: string): Server => {
    const server = new Server(
      { name: SERVER_NAME, version: SERVER_VERSION },
      { capabilities: { tools: { listChanged: false } }, instructions: INSTRUCTIONS },
    );
    server.setRequestHandler(ListToolsRequestSchema, () => {
      const info = services.tokens.lookup(token);
      return { tools: info ? visible(info.scope).map(describe) : [] };
    });
    server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
      const info = services.tokens.lookup(token);
      if (!info) throw new McpError(ErrorCode.InvalidRequest, "This session token was revoked.");
      const tool = visible(info.scope).find((t) => t.name === request.params.name);
      if (!tool) {
        throw new McpError(
          ErrorCode.InvalidParams,
          info.scope === "helper"
            ? "A helper cannot use KivoBot's tools."
            : `There is no KivoBot tool called ${request.params.name}.`,
        );
      }
      return callTool(services, info, tool, request.params.arguments ?? {}, extra.signal);
    });
    return server;
  };

  return {
    async handle(req) {
      const own = options.origin?.() ?? null;
      if (own) {
        const origin = req.headers.get("origin");
        if (origin !== null && origin !== own) {
          log.warn("mcp.refused", { reason: "origin" });
          return rpcError(403, -32001, "This origin may not use KivoBot's tools.");
        }
      }
      const token = bearerOf(req);
      const info = token ? services.tokens.lookup(token) : null;
      if (!token || !info) {
        if (token) dropSessionsOf(token);
        if (token && services.tokens.ended?.(token)) {
          // A closing engine's last request after its session ended: expected, not a warning.
          log.info("mcp.refused", { reason: "ended_token" });
        } else {
          log.warn("mcp.refused", { reason: token ? "unknown_token" : "no_token" });
        }
        return rpcError(401, -32001, "A valid KivoBot session token is required.", {
          "www-authenticate": 'Bearer realm="kivobot"',
        });
      }
      const sessionId = req.headers.get("mcp-session-id");
      if (sessionId) {
        const session = sessions.get(sessionId);
        // A session opened with another token is treated as unknown, so ids leak nothing.
        if (!session || session.token !== token) {
          return rpcError(404, -32001, "Session not found.");
        }
        return session.transport.handleRequest(req);
      }
      if (req.method !== "POST") {
        return rpcError(405, -32000, "Open a session with an initialize request first.", {
          allow: "POST",
        });
      }
      const transport = new WebStandardStreamableHTTPServerTransport({
        sessionIdGenerator: () => crypto.randomUUID(),
        onsessioninitialized: (id) => {
          sessions.set(id, { token, transport, openedAt: Date.now() });
          const mine = [...sessions.entries()].filter(([, s]) => s.token === token);
          if (mine.length > SESSIONS_PER_TOKEN) {
            mine.sort((a, b) => a[1].openedAt - b[1].openedAt);
            for (const [old] of mine.slice(0, mine.length - SESSIONS_PER_TOKEN)) closeSession(old);
          }
        },
        onsessionclosed: (id) => {
          sessions.delete(id);
        },
      });
      await makeServer(token).connect(transport);
      return transport.handleRequest(req);
    },
    dropToken(token) {
      dropSessionsOf(token);
    },
    listTools(scope) {
      return visible(scope).map(describe);
    },
    sessionCount() {
      return sessions.size;
    },
    async close() {
      // Closing one by one with await hung once while an engine held the GET stream (Q4).
      const all = [...sessions.values()];
      sessions.clear();
      await Promise.all(
        all.map((s) =>
          Promise.race([
            s.transport.close().catch(() => {}),
            new Promise((resolve) => setTimeout(resolve, CLOSE_LIMIT_MS)),
          ]),
        ),
      );
    },
  };

  function dropSessionsOf(token: string): void {
    for (const [id, session] of sessions) if (session.token === token) closeSession(id);
  }
}

async function callTool(
  services: BotToolsServices,
  info: TokenInfo,
  tool: ToolDef,
  rawArgs: Record<string, unknown>,
  signal: AbortSignal,
): Promise<CallToolResult> {
  const { runtime } = services;
  const bot = runtime.store.bots.get(info.botId);
  if (!bot) return errorResult("This bot no longer exists.");
  const parsed = tool.input.safeParse(rawArgs);
  if (!parsed.success) {
    return errorResult(inputError(parsed.error, tool.name));
  }
  const run = activeRunOn(services, info);
  const started = Date.now();
  try {
    const result = await tool.run(parsed.data as never, {
      token: info,
      bot,
      run,
      signal,
      holdMs: services.holdMs?.(info),
      services,
    });
    runtime.log.info("mcp.tool_call", {
      tool: tool.name,
      botId: bot.id,
      runId: run?.id ?? null,
      ok: !result.isError,
      ms: Date.now() - started,
    });
    // A result the tool returned is in the tool's own words, an error included: only the
    // size is checked here. `plainError` is for what a tool threw.
    const text = tool.ownCap ? result.text : capResult(result.text);
    const content: CallToolResult["content"] = [{ type: "text", text }];
    if (result.image) content.push({ type: "image", ...result.image });
    return { content, isError: result.isError };
  } catch (error) {
    const message =
      error instanceof CoreError || error instanceof Error ? error.message : String(error);
    runtime.log.warn("mcp.tool_failed", {
      tool: tool.name,
      botId: bot.id,
      runId: run?.id ?? null,
      message,
    });
    return errorResult(plainError(message, tool.name));
  }
}

/** The run active on the token's session (master plan 4.7). */
function activeRunOn(services: BotToolsServices, info: TokenInfo): RunRecord | null {
  return (
    services.runtime.store.runs
      .listByStatus(ACTIVE_STATUSES)
      .find((r) => r.sessionId === info.sessionId && r.botId === info.botId) ?? null
  );
}

function inputSchemaOf(tool: ToolDef): Tool["inputSchema"] {
  const schema = z.toJSONSchema(tool.input, { io: "input" }) as Record<string, unknown>;
  delete schema.$schema;
  return { ...schema, type: "object" } as Tool["inputSchema"];
}

function errorResult(text: string): CallToolResult {
  return { content: [{ type: "text", text }], isError: true };
}

function bearerOf(req: Request): string | null {
  const header = req.headers.get("authorization") ?? "";
  if (!header.startsWith("Bearer ")) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

function rpcError(
  status: number,
  code: number,
  message: string,
  headers: Record<string, string> = {},
): Response {
  return Response.json({ jsonrpc: "2.0", id: null, error: { code, message } }, { status, headers });
}

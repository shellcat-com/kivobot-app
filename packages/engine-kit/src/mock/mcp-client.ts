// A small MCP client for the mock engine. It speaks Streamable HTTP: one POST per message,
// with a JSON or an event-stream reply. It covers what a scenario needs: initialize,
// tools/list, and tools/call. Real engines use their own clients.

export interface McpToolResult {
  content: Array<{ type: string; text?: string; [key: string]: unknown }>;
  isError?: boolean;
  structuredContent?: unknown;
}

export class McpError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = "McpError";
  }
}

const PROTOCOL_VERSION = "2025-06-18";

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: number | string | null;
  result?: unknown;
  error?: { code: number; message: string };
}

export class McpClient {
  private nextId = 1;
  private sessionId: string | null = null;
  private protocolVersion: string | null = null;
  private ready: Promise<void> | null = null;

  constructor(
    private readonly url: string,
    private readonly token: string,
    private readonly options: { timeoutMs?: number; signal?: AbortSignal } = {},
  ) {}

  async listTools(): Promise<Array<{ name: string; description?: string; inputSchema?: unknown }>> {
    await this.initialize();
    const result = (await this.request("tools/list", {})) as { tools: Array<{ name: string }> };
    return result.tools;
  }

  async callTool(name: string, args: Record<string, unknown>): Promise<McpToolResult> {
    await this.initialize();
    return (await this.request("tools/call", { name, arguments: args })) as McpToolResult;
  }

  /** Ends the MCP session on the server. Errors are ignored. */
  async close(): Promise<void> {
    if (this.sessionId === null) return;
    try {
      await fetch(this.url, { method: "DELETE", headers: this.headers() });
    } catch {
      // The server may already be gone.
    }
    this.sessionId = null;
  }

  private initialize(): Promise<void> {
    this.ready ??= (async () => {
      const result = (await this.request("initialize", {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: {},
        clientInfo: { name: "kivobot-mock-engine", version: "1" },
      })) as { protocolVersion?: string };
      this.protocolVersion = result.protocolVersion ?? PROTOCOL_VERSION;
      await this.post({ jsonrpc: "2.0", method: "notifications/initialized" });
    })();
    return this.ready;
  }

  private headers(): Record<string, string> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${this.token}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    };
    if (this.sessionId !== null) headers["mcp-session-id"] = this.sessionId;
    if (this.protocolVersion !== null) headers["mcp-protocol-version"] = this.protocolVersion;
    return headers;
  }

  private async request(method: string, params: unknown): Promise<unknown> {
    const id = this.nextId++;
    const response = await this.post({ jsonrpc: "2.0", id, method, params });
    const message = await readResponse(response, id);
    if (message.error) throw new McpError(message.error.message);
    return message.result;
  }

  private async post(body: unknown): Promise<Response> {
    const signals = [AbortSignal.timeout(this.options.timeoutMs ?? 300_000)];
    if (this.options.signal) signals.push(this.options.signal);
    const response = await fetch(this.url, {
      method: "POST",
      headers: this.headers(),
      body: JSON.stringify(body),
      signal: AbortSignal.any(signals),
    });
    if (!response.ok) {
      throw new McpError(
        `The KivoBot tools answered with HTTP ${response.status}.`,
        response.status,
      );
    }
    const session = response.headers.get("mcp-session-id");
    if (session) this.sessionId = session;
    return response;
  }
}

async function readResponse(response: Response, id: number): Promise<JsonRpcResponse> {
  const type = response.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const body = (await response.json()) as JsonRpcResponse | JsonRpcResponse[];
    const found = (Array.isArray(body) ? body : [body]).find((m) => m.id === id);
    if (!found) throw new McpError("The KivoBot tools sent no answer.");
    return found;
  }
  if (type.includes("text/event-stream") && response.body) {
    for await (const data of sseData(response.body)) {
      let message: JsonRpcResponse;
      try {
        message = JSON.parse(data) as JsonRpcResponse;
      } catch {
        continue;
      }
      if (message.id === id && ("result" in message || "error" in message)) return message;
    }
    throw new McpError("The KivoBot tools closed the stream without an answer.");
  }
  throw new McpError(`The KivoBot tools sent an unexpected reply (${type || "no type"}).`);
}

/** Yields the `data` of each server-sent event. */
async function* sseData(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffer = "";
  let data: string[] = [];
  for await (const chunk of body) {
    buffer += decoder.decode(chunk, { stream: true });
    let newline = buffer.indexOf("\n");
    while (newline !== -1) {
      const line = buffer.slice(0, newline).replace(/\r$/, "");
      buffer = buffer.slice(newline + 1);
      if (line === "") {
        if (data.length > 0) yield data.join("\n");
        data = [];
      } else if (line.startsWith("data:")) {
        data.push(line.slice(5).replace(/^ /, ""));
      }
      newline = buffer.indexOf("\n");
    }
  }
  if (data.length > 0) yield data.join("\n");
}

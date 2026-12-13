// The stdio bridge: for an ACP agent that cannot take an HTTP MCP server (master plan 4.7).
// The agent starts it as a stdio MCP server. It reads one JSON-RPC message per line from
// stdin, posts each to the daemon's /mcp (Streamable HTTP) with the session's bearer token,
// and writes every message that comes back to stdout, one per line.
//
// Requests are answered in any order, so one held tool call does not hold up the others.
// At most 8 are in flight; the rest wait their turn. `initialize` goes alone, because its
// answer carries the MCP session id. Each request gets 330 seconds (one tool call's limit
// plus a margin), and an answer over 8 MB is refused, so a stalled or runaway daemon cannot
// hang the bridge or fill its memory. Both end as a JSON-RPC error for that request.
// The bridge does not open the server's optional GET stream: KivoBot's tools answer on POST.

import { createLineSplitter } from "@kivobot/engine-kit/process";

/** One request's time limit: the 5-minute tool call limit plus a margin. */
export const BRIDGE_REQUEST_TIMEOUT_MS = 330_000;
/** Requests sent to the daemon at the same time. */
export const BRIDGE_MAX_IN_FLIGHT = 8;
/** The largest SSE frame or JSON answer the bridge reads, in bytes. */
export const BRIDGE_MAX_FRAME_BYTES = 8 * 1024 * 1024;

export interface BridgeOptions {
  url: string;
  /** The session's bearer token. A secret: never logged. */
  token: string;
  input: AsyncIterable<Uint8Array>;
  /** Writes one line, with its "\n". */
  write: (line: string) => void;
  fetchImpl?: typeof fetch;
  /** For tests. */
  requestTimeoutMs?: number;
  maxInFlight?: number;
  maxFrameBytes?: number;
}

type Message = { jsonrpc?: string; id?: string | number | null; method?: string; result?: unknown };

class TooLarge extends Error {}

export async function runBridge(options: BridgeOptions): Promise<void> {
  const doFetch = options.fetchImpl ?? fetch;
  const timeoutMs = options.requestTimeoutMs ?? BRIDGE_REQUEST_TIMEOUT_MS;
  const maxFrame = options.maxFrameBytes ?? BRIDGE_MAX_FRAME_BYTES;
  const slots = new Slots(options.maxInFlight ?? BRIDGE_MAX_IN_FLIGHT);
  let sessionId: string | null = null;
  let protocolVersion: string | null = null;
  const inflight = new Set<Promise<void>>();
  const emit = (msg: unknown) => options.write(`${JSON.stringify(msg)}\n`);

  const post = async (msg: Message): Promise<void> => {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${options.token}`,
    };
    if (sessionId) headers["mcp-session-id"] = sessionId;
    if (protocolVersion) headers["mcp-protocol-version"] = protocolVersion;
    const abort = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      abort.abort();
    }, timeoutMs);
    // Set once an answer for this request has been written, so a late failure adds no error.
    let answered = false;
    const fail = (message: string) => {
      if (hasId(msg) && !answered) {
        answered = true;
        emit(rpcError(msg.id, message));
      }
    };
    const onMessage = (value: unknown) => {
      if (msg.method === "initialize" && isObject(value) && isObject(value.result)) {
        const v = value.result.protocolVersion;
        if (typeof v === "string") protocolVersion = v;
      }
      if (isObject(value) && hasId(msg) && value.id === msg.id) answered = true;
      emit(value);
    };
    try {
      const response = await doFetch(options.url, {
        method: "POST",
        headers,
        body: JSON.stringify(msg),
        signal: abort.signal,
      });
      const sid = response.headers.get("mcp-session-id");
      if (sid) sessionId = sid;
      if (response.status === 202 || response.status === 204) {
        await response.body?.cancel().catch(() => {});
        return;
      }
      if (!response.ok) {
        await response.body?.cancel().catch(() => {});
        fail(`KivoBot answered with HTTP ${response.status}.`);
        return;
      }
      const type = response.headers.get("content-type") ?? "";
      if (type.includes("text/event-stream")) {
        await readSse(response, maxFrame, onMessage);
        return;
      }
      const text = await readCapped(response, maxFrame);
      if (!text.trim()) return;
      let value: unknown;
      try {
        value = JSON.parse(text);
      } catch {
        fail("KivoBot sent an answer that is not JSON.");
        return;
      }
      if (Array.isArray(value)) for (const v of value) onMessage(v);
      else onMessage(value);
    } catch (error) {
      if (error instanceof TooLarge) {
        abort.abort();
        fail(`KivoBot sent a message over ${sizeText(maxFrame)}.`);
      } else if (timedOut) {
        fail(`KivoBot did not answer within ${timeoutMs / 1000} seconds.`);
      } else {
        fail("KivoBot is not reachable.");
      }
    } finally {
      clearTimeout(timer);
    }
  };

  const send = (msg: Message): void => {
    const task = slots
      .run(() => post(msg))
      .finally(() => {
        inflight.delete(task);
      });
    inflight.add(task);
  };

  const splitter = createLineSplitter();
  const handle = async (line: string): Promise<void> => {
    if (!line.trim()) return;
    let msg: Message;
    try {
      msg = JSON.parse(line) as Message;
    } catch {
      emit({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    if (msg.method === "initialize") {
      await Promise.all(inflight);
      await post(msg);
      return;
    }
    send(msg);
  };

  for await (const chunk of options.input) {
    for (const line of splitter.push(chunk)) await handle(line);
  }
  for (const line of splitter.end()) await handle(line);
  await Promise.all(inflight);
  if (sessionId) {
    // End the MCP session on the server. A failure here changes nothing.
    await doFetch(options.url, {
      method: "DELETE",
      headers: { authorization: `Bearer ${options.token}`, "mcp-session-id": sessionId },
      signal: AbortSignal.timeout(5_000),
    }).catch(() => {});
  }
}

/** Runs at most `size` tasks at once. The others wait in order. */
class Slots {
  private free: number;
  private readonly queue: Array<() => void> = [];

  constructor(size: number) {
    this.free = Math.max(1, size);
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.free > 0) this.free -= 1;
    else await new Promise<void>((resolve) => this.queue.push(resolve));
    try {
      return await task();
    } finally {
      const next = this.queue.shift();
      if (next) next();
      else this.free += 1;
    }
  }
}

/** Reads a whole body as text. Throws TooLarge past `max` bytes. */
async function readCapped(response: Response, max: number): Promise<string> {
  if (!response.body) return "";
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength;
    if (size > max) throw new TooLarge();
    text += decoder.decode(chunk, { stream: true });
  }
  return text + decoder.decode();
}

/**
 * Reads a server-sent event stream and passes on the JSON of each `data` field. Throws
 * TooLarge when one event grows past `max` bytes.
 */
async function readSse(
  response: Response,
  max: number,
  onMessage: (value: unknown) => void,
): Promise<void> {
  if (!response.body) return;
  const decoder = new TextDecoder();
  let buffer = "";
  const flush = (block: string) => {
    const data = block
      .split("\n")
      .filter((l) => l.startsWith("data:"))
      .map((l) => l.slice(5).replace(/^ /, ""))
      .join("\n");
    if (!data.trim()) return;
    try {
      onMessage(JSON.parse(data));
    } catch {
      // Not JSON: a keep-alive or a comment.
    }
  };
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true }).replace(/\r\n?/g, "\n");
    let index = buffer.indexOf("\n\n");
    while (index >= 0) {
      flush(buffer.slice(0, index));
      buffer = buffer.slice(index + 2);
      index = buffer.indexOf("\n\n");
    }
    // The event still arriving. A UTF-16 unit is at most 3 bytes, so count bytes only near the cap.
    if (buffer.length * 3 > max && Buffer.byteLength(buffer) > max) throw new TooLarge();
  }
  buffer += decoder.decode();
  if (buffer.trim()) flush(buffer);
}

function sizeText(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return Number.isInteger(mb) ? `${mb} MB` : `${bytes} bytes`;
}

function rpcError(id: string | number | null | undefined, message: string) {
  return { jsonrpc: "2.0", id: id ?? null, error: { code: -32603, message } };
}

function hasId(msg: Message): msg is Message & { id: string | number } {
  return msg.id !== undefined && msg.id !== null;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

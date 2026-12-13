import { afterAll, describe, expect, test } from "bun:test";
import { BRIDGE_SCRIPT } from ".";
import {
  BRIDGE_MAX_FRAME_BYTES,
  BRIDGE_MAX_IN_FLIGHT,
  BRIDGE_REQUEST_TIMEOUT_MS,
  runBridge,
} from "./bridge";

const TOKEN = "bridge-token-123";
const seen: Array<{ method: string; http: string; session: string | null; auth: boolean }> = [];

// A small Streamable HTTP server: JSON for initialize, SSE for tools/call, 202 for notifications.
const server = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  async fetch(req) {
    const auth = req.headers.get("authorization") === `Bearer ${TOKEN}`;
    const session = req.headers.get("mcp-session-id");
    if (req.method === "DELETE") {
      seen.push({ method: "DELETE", http: "DELETE", session, auth });
      return new Response(null, { status: 204 });
    }
    const body = (await req.json()) as { id?: number; method: string; params?: { name?: string } };
    seen.push({ method: body.method, http: req.method, session, auth });
    if (!auth) return new Response("no", { status: 401 });
    if (body.id === undefined) return new Response(null, { status: 202 });
    if (body.method === "initialize") {
      return Response.json(
        {
          jsonrpc: "2.0",
          id: body.id,
          result: { protocolVersion: "2025-06-18", capabilities: {} },
        },
        { headers: { "mcp-session-id": "sid-1" } },
      );
    }
    if (body.method === "tools/call") {
      const wait = body.params?.name === "slow" ? 300 : 0;
      const stream = new ReadableStream({
        async start(controller) {
          const enc = new TextEncoder();
          controller.enqueue(enc.encode(": keep-alive\n\n"));
          await Bun.sleep(wait);
          const msg = {
            jsonrpc: "2.0",
            id: body.id,
            result: { content: [{ type: "text", text: body.params?.name }] },
          };
          controller.enqueue(enc.encode(`event: message\ndata: ${JSON.stringify(msg)}\n\n`));
          controller.close();
        },
      });
      return new Response(stream, { headers: { "content-type": "text/event-stream" } });
    }
    return Response.json({ jsonrpc: "2.0", id: body.id, error: { code: -32601, message: "nf" } });
  },
});
afterAll(() => server.stop(true));

const concurrent = { now: 0, max: 0 };
// Endpoints for the limits: one that never answers, one that counts requests in flight, and
// two that send answers over the cap.
const limits = Bun.serve({
  port: 0,
  hostname: "127.0.0.1",
  idleTimeout: 0,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    const body = (await req.json()) as { id?: number };
    if (body.id === undefined) return new Response(null, { status: 202 });
    if (path === "/stall") {
      return new Response(
        new ReadableStream({
          start() {
            // Never sends anything.
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    }
    if (path === "/count") {
      concurrent.now += 1;
      concurrent.max = Math.max(concurrent.max, concurrent.now);
      await Bun.sleep(50);
      concurrent.now -= 1;
      return Response.json({ jsonrpc: "2.0", id: body.id, result: {} });
    }
    if (path === "/big-sse") {
      const huge = `data: ${"x".repeat(5_000)}`;
      return new Response(huge, { headers: { "content-type": "text/event-stream" } });
    }
    return new Response(
      JSON.stringify({ jsonrpc: "2.0", id: body.id, result: "y".repeat(5_000) }),
      {
        headers: { "content-type": "application/json" },
      },
    );
  },
});
afterAll(() => limits.stop(true));
const BASE = `http://127.0.0.1:${limits.port}`;
const MCP_URL = `http://127.0.0.1:${server.port}/mcp`;

function linesOf(...msgs: unknown[]): AsyncIterable<Uint8Array> {
  const enc = new TextEncoder();
  return (async function* () {
    for (const m of msgs) yield enc.encode(`${JSON.stringify(m)}\n`);
  })();
}

describe("stdio bridge", () => {
  test("forwards with the bearer, keeps the session id, reads SSE, answers out of order", async () => {
    seen.length = 0;
    const out: unknown[] = [];
    await runBridge({
      url: MCP_URL,
      token: TOKEN,
      input: linesOf(
        { jsonrpc: "2.0", id: 1, method: "initialize", params: {} },
        { jsonrpc: "2.0", method: "notifications/initialized" },
        { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "slow" } },
        { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "fast" } },
      ),
      write: (line) => out.push(JSON.parse(line)),
    });
    expect(out.map((m) => (m as { id: number }).id)).toEqual([1, 3, 2]);
    expect(out[1]).toEqual({
      jsonrpc: "2.0",
      id: 3,
      result: { content: [{ type: "text", text: "fast" }] },
    });
    expect(seen.every((s) => s.auth)).toBe(true);
    expect(seen[0]).toMatchObject({ method: "initialize", session: null });
    expect(seen.slice(1).every((s) => s.session === "sid-1")).toBe(true);
    expect(seen.at(-1)?.method).toBe("DELETE");
  });

  test("an HTTP error becomes a JSON-RPC error for that request", async () => {
    const out: unknown[] = [];
    await runBridge({
      url: MCP_URL,
      token: "wrong",
      input: linesOf({ jsonrpc: "2.0", id: 7, method: "tools/list" }),
      write: (line) => out.push(JSON.parse(line)),
    });
    expect(out).toEqual([
      {
        jsonrpc: "2.0",
        id: 7,
        error: { code: -32603, message: "KivoBot answered with HTTP 401." },
      },
    ]);
  });

  test("a request the daemon never answers ends with a JSON-RPC error, and the bridge stops", async () => {
    const out: unknown[] = [];
    const started = performance.now();
    await runBridge({
      url: `${BASE}/stall`,
      token: TOKEN,
      requestTimeoutMs: 300,
      input: linesOf(
        { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "x" } },
        { jsonrpc: "2.0", method: "notifications/x" },
      ),
      write: (line) => out.push(JSON.parse(line)),
    });
    expect(performance.now() - started).toBeLessThan(5_000);
    expect(out).toEqual([
      {
        jsonrpc: "2.0",
        id: 1,
        error: { code: -32603, message: "KivoBot did not answer within 0.3 seconds." },
      },
    ]);
  });

  test("the default time limit is 330 seconds", () => {
    expect(BRIDGE_REQUEST_TIMEOUT_MS).toBe(330_000);
    expect(BRIDGE_MAX_IN_FLIGHT).toBe(8);
    expect(BRIDGE_MAX_FRAME_BYTES).toBe(8 * 1024 * 1024);
  });

  test("at most 8 requests are in flight; the rest wait and all are answered", async () => {
    concurrent.now = 0;
    concurrent.max = 0;
    const out: Array<{ id: number }> = [];
    const msgs = Array.from({ length: 20 }, (_, i) => ({
      jsonrpc: "2.0",
      id: i + 1,
      method: "tools/call",
      params: { name: "slow" },
    }));
    await runBridge({
      url: `${BASE}/count`,
      token: TOKEN,
      input: linesOf(...msgs),
      write: (line) => out.push(JSON.parse(line)),
    });
    expect(concurrent.max).toBe(8);
    expect(out.map((m) => m.id).sort((a, b) => a - b)).toEqual(msgs.map((m) => m.id));
  });

  test("an SSE frame over the cap is refused with a JSON-RPC error", async () => {
    const out: unknown[] = [];
    await runBridge({
      url: `${BASE}/big-sse`,
      token: TOKEN,
      maxFrameBytes: 1_000,
      input: linesOf({ jsonrpc: "2.0", id: 5, method: "tools/call" }),
      write: (line) => out.push(JSON.parse(line)),
    });
    expect(out).toEqual([
      {
        jsonrpc: "2.0",
        id: 5,
        error: { code: -32603, message: "KivoBot sent a message over 1000 bytes." },
      },
    ]);
  });

  test("a JSON answer over the cap is refused too", async () => {
    const out: unknown[] = [];
    await runBridge({
      url: `${BASE}/big-json`,
      token: TOKEN,
      maxFrameBytes: 1_000,
      input: linesOf({ jsonrpc: "2.0", id: 6, method: "tools/list" }),
      write: (line) => out.push(JSON.parse(line)),
    });
    expect(out).toEqual([
      {
        jsonrpc: "2.0",
        id: 6,
        error: { code: -32603, message: "KivoBot sent a message over 1000 bytes." },
      },
    ]);
  });

  test("the command forwards stdin to the server and stops at end of input", async () => {
    const proc = Bun.spawn([process.execPath, BRIDGE_SCRIPT], {
      stdin: "pipe",
      stdout: "pipe",
      stderr: "pipe",
      env: { PATH: process.env.PATH, KIVOBOT_MCP_URL: MCP_URL, KIVOBOT_MCP_TOKEN: TOKEN },
    });
    proc.stdin.write(
      `${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} })}\n`,
    );
    proc.stdin.end();
    const text = await new Response(proc.stdout).text();
    expect(await proc.exited).toBe(0);
    expect(JSON.parse(text.trim())).toMatchObject({
      id: 1,
      result: { protocolVersion: "2025-06-18" },
    });
  });

  test("the command refuses to start without its variables", async () => {
    const proc = Bun.spawn([process.execPath, BRIDGE_SCRIPT], {
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
      env: { PATH: process.env.PATH },
    });
    expect(await proc.exited).toBe(2);
  });
});

// A fake MCP server over stdio, for tests: `bun fake-stdio-server.ts <modern|legacy> [--helper]`.
// With --helper it starts a long `sleep` of its own, the way some servers start helpers, so a
// test can check that disconnecting ends the whole process group. The `pids` tool reports
// both pids.

import { spawn } from "node:child_process";
import { McpServer as LegacyMcpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { McpServer } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { z } from "zod";

const era = process.argv[2] === "legacy" ? "legacy" : "modern";
const helper = process.argv.includes("--helper")
  ? spawn("sleep", ["300"], { stdio: "ignore" })
  : null;

const pids = () => JSON.stringify({ server: process.pid, helper: helper?.pid ?? null });

if (era === "modern") {
  serveStdio(() => {
    const s = new McpServer({ name: "fake-stdio-modern", version: "1.0.0" });
    s.registerTool(
      "echo",
      {
        description: "Says the text back.",
        inputSchema: z.object({ text: z.string() }),
        annotations: { readOnlyHint: true },
      },
      async ({ text }) => ({ content: [{ type: "text", text: `echo:${text}` }] }),
    );
    s.registerTool(
      "pids",
      { description: "The server's pids.", annotations: { readOnlyHint: true } },
      async () => ({ content: [{ type: "text", text: pids() }] }),
    );
    return s;
  });
} else {
  const s = new LegacyMcpServer({ name: "fake-stdio-legacy", version: "1.0.0" });
  s.registerTool(
    "echo",
    {
      description: "Says the text back.",
      inputSchema: { text: z.string() },
      annotations: { readOnlyHint: true },
    },
    async ({ text }) => ({ content: [{ type: "text", text: `echo:${text}` }] }),
  );
  s.registerTool(
    "pids",
    { description: "The server's pids.", annotations: { readOnlyHint: true } },
    async () => ({ content: [{ type: "text", text: pids() }] }),
  );
  await s.connect(new StdioServerTransport());
}

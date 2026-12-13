import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { FAKE_STDIO_SERVER, type FakeMcpServer, startFakeMcpServer } from "../testing";
import { serverEnv } from "./command";
import { McpLink } from "./link";

// The spike from the T19 packet, kept as a test: the official MCP client (v2) runs under Bun
// and speaks both protocol forms, over HTTP and over stdio.

async function until(check: () => boolean, label: string, ms = 5_000): Promise<void> {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${label}`);
    await Bun.sleep(10);
  }
}

const noop = { clientVersion: "test", onToolsChanged() {}, onClosed() {} };

describe("McpLink over HTTP", () => {
  let modern: FakeMcpServer;
  let legacy: FakeMcpServer;
  beforeAll(() => {
    modern = startFakeMcpServer({ era: "modern" });
    legacy = startFakeMcpServer({ era: "legacy" });
  });
  afterAll(async () => {
    await modern.stop();
    await legacy.stop();
  });

  for (const era of ["modern", "legacy"] as const) {
    test(`the ${era} form connects, lists tools, calls one, and follows list changes`, async () => {
      const server = era === "modern" ? modern : legacy;
      let changed: string[] = [];
      const link = await McpLink.open(
        { kind: "http", url: server.url, auth: null },
        { ...noop, onToolsChanged: (tools) => (changed = tools.map((t) => t.name)) },
      );
      expect(link.protocolVersion).toBe(era === "modern" ? "2026-07-28" : "2025-11-25");
      const tools = await link.listTools();
      expect(tools.map((t) => t.name)).toEqual(["echo", "add_note", "remove_all", "plain"]);
      expect(tools[0]?.annotations?.readOnlyHint).toBe(true);
      const result = await link.callTool("echo", { text: "hi" }, { timeoutMs: 5_000 });
      expect(result.content).toEqual([{ type: "text", text: "echo:hi" }]);

      server.addTool({ name: `late_${era}`, description: "Added later.", readOnly: true });
      await until(() => changed.includes(`late_${era}`), "the new tool list");
      await link.close();
    });
  }
});

describe("McpLink over stdio", () => {
  for (const era of ["modern", "legacy"] as const) {
    test(`the ${era} form connects, lists tools, and calls one`, async () => {
      const link = await McpLink.open(
        {
          kind: "stdio",
          command: process.execPath,
          args: [FAKE_STDIO_SERVER, era],
          env: serverEnv(),
        },
        noop,
      );
      expect(link.protocolVersion).toBe(era === "modern" ? "2026-07-28" : "2025-11-25");
      expect((await link.listTools()).map((t) => t.name)).toEqual(["echo", "pids"]);
      const result = await link.callTool("echo", { text: "yo" }, { timeoutMs: 5_000 });
      expect(result.content).toEqual([{ type: "text", text: "echo:yo" }]);
      const pid = link.pid;
      expect(pid).toBeGreaterThan(1);
      await link.close();
      expect(alive(pid as number)).toBe(false);
    });
  }
});

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// Fakes for the gateway's tests and for the tasks built on it (T20, T21, T22): a provider,
// a secret store, fake MCP servers in both protocol forms, a fake authorization server, and
// a fake stdio server.

import { join } from "node:path";
import { textResult } from "../mcp-provider";
import type { AppCallResult, AppProvider, AppToolDescriptor, ProviderStatus } from "../types";

export { type MemorySecretStore, memorySecretStore } from "../secrets";
export { type FakeAuthOptions, type FakeAuthServer, startFakeAuthServer } from "./fake-auth-server";
export {
  BASE_TOOLS,
  type Era,
  type FakeMcpOptions,
  type FakeMcpServer,
  type FakeTool,
  startFakeMcpServer,
} from "./fake-mcp-server";
export {
  type FakeRegistryServer,
  fakeRegistryEntries,
  startFakeRegistry,
} from "./fake-registry";

/** The fake registry script, for a browser test's separate process (M2, T45). */
export const FAKE_REGISTRY_SERVER = join(import.meta.dir, "fake-registry.ts");

/** The fake stdio server script, for a custom connector's command. */
export const FAKE_STDIO_SERVER = join(import.meta.dir, "fake-stdio-server.ts");

export interface FakeProvider extends AppProvider {
  /** Every call, in order. */
  readonly calls: Array<{ name: string; args: Record<string, unknown> }>;
  /** Replaces the tool list and tells listeners. */
  setTools(tools: AppToolDescriptor[]): void;
  setStatus(status: ProviderStatus): void;
  /** How many times the gateway closed it. */
  readonly closed: () => number;
}

/**
 * A provider that is not an MCP server, such as a This Mac app. By default every call
 * answers `<tool>:<args as JSON>`.
 */
export function fakeProvider(
  id: string,
  tools: AppToolDescriptor[],
  answer: (
    name: string,
    args: Record<string, unknown>,
  ) => AppCallResult | Promise<AppCallResult> = (name, args) =>
    textResult(`${name}:${JSON.stringify(args)}`),
): FakeProvider {
  let list = tools;
  let status: ProviderStatus = { state: "ready" };
  const listeners = new Set<() => void>();
  const calls: FakeProvider["calls"] = [];
  let closed = 0;
  return {
    id,
    calls,
    async listTools() {
      return list;
    },
    async callTool(name, args) {
      calls.push({ name, args });
      return answer(name, args);
    },
    status: () => status,
    onToolsChanged(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setTools(next) {
      list = next;
      for (const listener of listeners) listener();
    },
    setStatus(next) {
      status = next;
    },
    async close() {
      closed++;
    },
    closed: () => closed,
  };
}

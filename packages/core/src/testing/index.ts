// Fakes for core's tests and for later tasks that test core: an in-memory store, a token
// issuer that keeps tokens in a map, and a runtime wired to the mock engine.

import type { Connection } from "@kivobot/contracts";
import type { EngineAdapter } from "@kivobot/engine-kit";
import { createMockAdapter, MOCK_DEFINITIONS, mockConnection } from "@kivobot/engine-kit/mock";
import { FakeClock } from "../clock";
import type { AdapterRegistry, Clock, CoreStore, SessionSupport } from "../ports";
import { Runtime, type RuntimeDeps } from "../runtime";
import { createMemoryStore } from "./memory-store";

export { createMemoryStore } from "./memory-store";

export interface FakeSupport extends SessionSupport {
  tokens: Map<string, { botId: string; sessionId: string; scope: "bot" | "helper" }>;
}

export function fakeSessionSupport(): FakeSupport {
  const tokens: FakeSupport["tokens"] = new Map();
  let n = 0;
  return {
    tokens,
    issueToken(botId, sessionId, scope) {
      const token = `token-${++n}`;
      tokens.set(token, { botId, sessionId, scope });
      return token;
    },
    revokeToken(token) {
      tokens.delete(token);
    },
    mcp: () => ({ url: "http://127.0.0.1:9/mcp", bridgeCommand: ["kivobot-bridge"] }),
    engineEnv: () => ({ PATH: "/usr/bin:/bin" }),
  };
}

/** A registry that looks adapters up by connection id. */
export function registryOf(adapters: Record<string, EngineAdapter>): AdapterRegistry {
  return { adapterFor: (connection: Connection) => adapters[connection.id] ?? null };
}

export interface TestRuntime {
  runtime: Runtime;
  store: CoreStore;
  clock: Clock;
  support: FakeSupport;
}

/**
 * A runtime on the in-memory store with the three mock connections. Scenarios run without
 * waiting unless `delayScale` says otherwise.
 */
export function testRuntime(
  options: {
    store?: CoreStore;
    clock?: Clock;
    delayScale?: number;
    adapters?: Record<string, EngineAdapter>;
    overrides?: Partial<RuntimeDeps>;
  } = {},
): TestRuntime {
  const store = options.store ?? createMemoryStore();
  const clock = options.clock ?? new FakeClock();
  const support = fakeSessionSupport();
  const adapters: Record<string, EngineAdapter> = {};
  for (const def of MOCK_DEFINITIONS) {
    store.connections.upsert(mockConnection(def, new Date(clock.now()).toISOString()));
    adapters[def.id] = createMockAdapter(def, { delayScale: options.delayScale ?? 0 });
  }
  Object.assign(adapters, options.adapters ?? {});
  const runtime = new Runtime({
    store,
    clock,
    adapters: registryOf(adapters),
    support,
    machine: { timeZone: "UTC", memoryGb: 16 },
    workspaceRoot: "/tmp/kivobot-test/workspaces",
    ...options.overrides,
  });
  return { runtime, store, clock, support };
}

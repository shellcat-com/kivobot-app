// The adapter registry. The lead owns this file and registers each real adapter here as its
// task merges. Real adapters are found by engine kind, the mock ones by connection id.

import type { AdapterRegistry } from "@kivobot/core/ports";
import { createAcpAdapters } from "@kivobot/engine-acp";
import { createClaudeAdapter } from "@kivobot/engine-claude";
import { codexAdapter } from "@kivobot/engine-codex";
import type { EngineAdapter, SessionContext } from "@kivobot/engine-kit";
import { createMockAdapter, MOCK_DEFINITIONS } from "@kivobot/engine-kit/mock";

/** What a provider gets on top of KivoBot's own start (T40). Values are secrets. */
export interface ProviderLaunch {
  args: string[];
  cwd: string | null;
  /** Variable values from the Keychain. Never log them. */
  env: Record<string, string>;
}

export interface EngineOptions {
  /** KIVOBOT_DEV=1. The mock connections exist only then. */
  dev: boolean;
  mockDelayScale: number;
  /**
   * T40: the launch arguments, working folder, and variables for a connection, read when one
   * of its sessions starts. Left out: none.
   */
  launch?: (connectionId: string) => ProviderLaunch;
}

/**
 * The adapter with `openSession` adding the provider's launch settings (T40). Variables go on
 * top of the usual environment; the preset's own variables still win over them, so a user
 * variable cannot undo KivoBot's settings. Arguments go after the adapter's own.
 */
export function withLaunch(adapter: EngineAdapter, read: () => ProviderLaunch): EngineAdapter {
  const openSession = (ctx: SessionContext) => {
    const launch = read();
    return adapter.openSession({
      ...ctx,
      env: { ...ctx.env, ...launch.env },
      ...(launch.args.length > 0 ? { launchArgs: launch.args } : {}),
      ...(launch.cwd ? { launchCwd: launch.cwd } : {}),
    });
  };
  return new Proxy(adapter, {
    get(target, key) {
      if (key === "openSession") return openSession;
      const value = Reflect.get(target, key, target);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

export function createEngineRegistry(options: EngineOptions): AdapterRegistry {
  const byConnection = new Map<string, EngineAdapter>();
  const acp = createAcpAdapters();
  const byKind = new Map<string, EngineAdapter>([
    ["claude", createClaudeAdapter()],
    ["codex", codexAdapter],
  ]);
  if (options.dev) {
    for (const def of MOCK_DEFINITIONS) {
      byConnection.set(def.id, createMockAdapter(def, { delayScale: options.mockDelayScale }));
    }
  }
  const wrapped = new Map<string, { base: EngineAdapter; adapter: EngineAdapter }>();
  return {
    adapterFor(connection) {
      const mock = byConnection.get(connection.id);
      if (mock) return mock;
      const base =
        connection.kind === "acp"
          ? connection.preset
            ? ((acp as Record<string, EngineAdapter>)[connection.preset] ?? null)
            : null
          : (byKind.get(connection.kind) ?? null);
      const launch = options.launch;
      if (!base || !launch) return base;
      const known = wrapped.get(connection.id);
      if (known?.base === base) return known.adapter;
      const adapter = withLaunch(base, () => launch(connection.id));
      wrapped.set(connection.id, { base, adapter });
      return adapter;
    },
  };
}

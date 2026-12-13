import type { EngineAdapter, ProbeResult } from "../types";
import { billingOf, billingTag, MOCK_CAPABILITIES, type MockDefinition } from "./connections";
import type { Scenario } from "./scenario";
import { scenarios as builtInScenarios } from "./scenarios";
import { MockSession } from "./session";

export interface MockAdapterOptions {
  /** Multiplies every wait in a scenario. 0 runs without waiting. Default 1. */
  delayScale?: number;
  /** Replaces the scenario list. For tests. */
  scenarios?: readonly Scenario[];
}

/** The mock engine for one mock connection. It needs no binary and makes no model request. */
export function createMockAdapter(
  def: MockDefinition,
  options: MockAdapterOptions = {},
): EngineAdapter {
  const list = options.scenarios ?? builtInScenarios;
  return {
    kind: "mock",
    async probe(): Promise<ProbeResult> {
      return {
        label: def.label,
        binaryPath: def.installed ? `/mock/bin/${def.id}` : null,
        version: def.installed ? "1.0.0" : null,
        state: def.installed ? "connected" : "not_installed",
        signInMethod: null,
        planLabel: null,
        billing: billingOf(def.id),
        capabilities: MOCK_CAPABILITIES,
        error: null,
      };
    },
    async listModels() {
      // A mock billed per token (KIVOBOT_MOCK_BILLING) tags its models the way a real one does.
      const tag = billingTag(billingOf(def.id));
      return def.models.map((m) => ({ ...m, tags: [tag] }));
    },
    signInCommand() {
      return null;
    },
    async openSession(ctx) {
      if (!def.installed) throw new Error(`${def.label} is not installed.`);
      return new MockSession(ctx, {
        label: def.label,
        scenarios: list,
        defaultScenario: "hello",
        delayScale: options.delayScale ?? 1,
      });
    },
  };
}

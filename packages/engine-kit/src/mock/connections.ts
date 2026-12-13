import type { BillingKind, Connection, EngineCapabilities, ModelInfo } from "@kivobot/contracts";

// The three mock connections of master plan 6.4. They exist only when KIVOBOT_DEV=1.
// Mock A and Mock B are ready, with two models each. Mock C is never installed.

export const MOCK_CAPABILITIES: EngineCapabilities = {
  resume: true,
  approvals: true,
  questions: true,
  interrupt: true,
  modelList: "static",
  effort: true,
  mcp: "http",
  images: false,
  usage: true,
  sandbox: false,
};

export interface MockDefinition {
  id: string;
  label: string;
  installed: boolean;
  models: ModelInfo[];
}

function model(id: string, label: string, isDefault: boolean, deep: boolean): ModelInfo {
  return {
    id,
    label,
    efforts: deep ? ["low", "medium", "high"] : [],
    defaultEffort: deep ? "medium" : null,
    isDefault,
    tags: ["local"],
    note: null,
    favorite: false,
    hidden: false,
  };
}

export const MOCK_A: MockDefinition = {
  id: "mock-a",
  label: "Mock A",
  installed: true,
  models: [
    model("mock-a-quick", "Mock A Quick", true, false),
    model("mock-a-deep", "Mock A Deep", false, true),
  ],
};

export const MOCK_B: MockDefinition = {
  id: "mock-b",
  label: "Mock B",
  installed: true,
  models: [
    model("mock-b-quick", "Mock B Quick", true, false),
    model("mock-b-deep", "Mock B Deep", false, true),
  ],
};

export const MOCK_C: MockDefinition = {
  id: "mock-c",
  label: "Mock C",
  installed: false,
  models: [],
};

export const MOCK_DEFINITIONS: readonly MockDefinition[] = [MOCK_A, MOCK_B, MOCK_C];

/**
 * How a mock connection bills. `local`, unless `KIVOBOT_MOCK_BILLING` names it, such as
 * `mock-b=api_key`, so the spending limits can be tried in development and browser tests.
 */
export function billingOf(id: string): BillingKind {
  for (const pair of (process.env.KIVOBOT_MOCK_BILLING ?? "").split(",")) {
    const [name, value] = pair.split("=").map((s) => s.trim());
    if (name === id && (value === "api_key" || value === "plan" || value === "free")) return value;
  }
  return "local";
}

/** The tag a model of a connection with this billing carries. */
export function billingTag(billing: BillingKind): ModelInfo["tags"][number] {
  if (billing === "api_key") return "paid";
  return billing === "unknown" ? "local" : billing;
}

/** The connection row for a mock definition, as detection would store it. */
export function mockConnection(def: MockDefinition, checkedAt: string): Connection {
  return {
    id: def.id,
    kind: "mock",
    preset: null,
    label: def.label,
    enabled: true,
    displayName: null,
    binaryPathOverride: null,
    binaryPath: def.installed ? `/mock/bin/${def.id}` : null,
    version: def.installed ? "1.0.0" : null,
    state: def.installed ? "connected" : "not_installed",
    signInMethod: null,
    planLabel: null,
    billing: billingOf(def.id),
    capabilities: MOCK_CAPABILITIES,
    lastCheckedAt: checkedAt,
    error: null,
  };
}

import type { Connection, EngineCapabilities, ModelInfo } from "@kivobot/contracts";
import type { FixtureScenario } from "./flag";

// Fixture providers for the dev flag, until the connections task (T10) is merged.
// The rows are the five providers of this build. Nothing here is read from this Mac.

import { DEFAULT_FREE_MODEL } from "../features/connections/status";

export { DEFAULT_FREE_MODEL };

const CHECKED_AT = () => new Date(Date.now() - 2 * 60_000).toISOString();

const caps = (over: Partial<EngineCapabilities> = {}): EngineCapabilities => ({
  resume: true,
  approvals: true,
  questions: true,
  interrupt: true,
  modelList: "dynamic",
  effort: true,
  mcp: "http",
  images: true,
  usage: true,
  sandbox: false,
  ...over,
});

function base(over: Partial<Connection> & Pick<Connection, "id" | "kind" | "label">): Connection {
  return {
    preset: null,
    enabled: true,
    displayName: null,
    binaryPathOverride: null,
    binaryPath: null,
    version: null,
    state: "not_installed",
    signInMethod: null,
    planLabel: null,
    billing: "unknown",
    capabilities: caps(),
    lastCheckedAt: CHECKED_AT(),
    error: null,
    ...over,
  };
}

/** The six providers. `states` shows the three states the default set does not. */
export function fixtureConnections(scenario: FixtureScenario): Connection[] {
  const claude = base({
    id: "claude",
    kind: "claude",
    label: "Claude Code",
    binaryPath: "/opt/homebrew/bin/claude",
    version: "2.1.328",
    state: "connected",
    signInMethod: "plan",
    planLabel: "Max plan",
    billing: "plan",
  });
  const codex = base({
    id: "codex",
    kind: "codex",
    label: "Codex",
    binaryPath: "/opt/homebrew/bin/codex",
    version: "0.170.0",
    state: "needs_sign_in",
  });
  const opencode = base({
    id: "opencode",
    kind: "acp",
    preset: "opencode",
    label: "OpenCode",
    binaryPath: "/Users/you/.opencode/bin/opencode",
    version: "1.19.5",
    state: "connected",
    signInMethod: "free",
    billing: "free",
    capabilities: caps({ modelList: "static", images: false }),
  });
  const cursor = base({
    id: "cursor",
    kind: "acp",
    preset: "cursor",
    label: "Cursor",
    capabilities: caps({ modelList: "static" }),
  });
  const grok = base({
    id: "grok",
    kind: "acp",
    preset: "grok",
    label: "Grok Build",
    capabilities: caps({ modelList: "static" }),
  });
  if (scenario === "states") {
    return [
      { ...claude, version: "2.2.0", state: "untested_version" },
      { ...codex, state: "error", error: "protocol_version" },
      { ...opencode, state: "checking", version: null, lastCheckedAt: null },
      cursor,
      grok,
    ];
  }
  return [claude, codex, opencode, cursor, grok];
}

function model(
  id: string,
  label: string,
  over: Partial<Omit<ModelInfo, "id" | "label">> = {},
): ModelInfo {
  return {
    id,
    label,
    efforts: ["low", "medium", "high"],
    defaultEffort: "medium",
    isDefault: false,
    tags: [],
    note: null,
    favorite: false,
    hidden: false,
    ...over,
  };
}

const FREE_NOTE = "Free while the provider offers it. Prompts may be kept or used for training.";

/** Model lists by connection id. The mock connections get the same models the mock engine has. */
export function fixtureModels(): Record<string, ModelInfo[]> {
  const local = (id: string, label: string, isDefault: boolean, deep: boolean) =>
    model(id, label, {
      isDefault,
      tags: ["local"],
      efforts: deep ? ["low", "medium", "high"] : [],
      defaultEffort: deep ? "medium" : null,
    });
  return {
    claude: [
      model("claude-opus-5-5", "Claude Opus 5.5", {
        isDefault: true,
        tags: ["plan"],
        favorite: true,
      }),
      model("claude-sonnet-5-5", "Claude Sonnet 5.5", { tags: ["plan"] }),
      model("claude-haiku-5-5", "Claude Haiku 5.5", {
        tags: ["plan"],
        efforts: [],
        defaultEffort: null,
      }),
      model("claude-fable-5-2", "Claude Fable 5.2", { tags: ["plan", "experimental"] }),
    ],
    codex: [
      model("gpt-6.2-sol", "GPT-6.2 Sol", { isDefault: true, tags: ["plan"] }),
      model("gpt-6.2-astra", "GPT-6.2 Astra", { tags: ["plan"] }),
      model("gpt-6.1-terra", "GPT-6.1 Terra", { tags: ["plan"] }),
    ],
    opencode: [
      model(DEFAULT_FREE_MODEL, "DeepSeek V4.1 Flash", {
        isDefault: true,
        tags: ["free"],
        note: FREE_NOTE,
        efforts: [],
        defaultEffort: null,
      }),
      model("opencode/qwen3.6-coder-free", "Qwen 3.6 Coder", { tags: ["free"], note: FREE_NOTE }),
      model("opencode/kimi-k2.6-free", "Kimi K2.6", { tags: ["free"], note: FREE_NOTE }),
      model("opencode/glm-5-free", "GLM 5", { tags: ["free", "experimental"], note: FREE_NOTE }),
      model("anthropic/claude-sonnet-5-5", "Claude Sonnet 5.5 (your key)", { tags: ["paid"] }),
    ],
    cursor: [],
    grok: [],
    "mock-a": [
      local("mock-a-quick", "Mock A Quick", true, false),
      local("mock-a-deep", "Mock A Deep", false, true),
    ],
    "mock-b": [
      local("mock-b-quick", "Mock B Quick", true, false),
      local("mock-b-deep", "Mock B Deep", false, true),
    ],
    "mock-c": [],
  };
}

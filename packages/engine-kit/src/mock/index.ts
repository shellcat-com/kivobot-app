// The mock engine (master plan 6.4). It implements the adapter interface and plays named
// scenarios: a message that contains `/mock tools` plays `scenarios/tools.ts`.
// Import it as `@kivobot/engine-kit/mock`.

export { createMockAdapter, type MockAdapterOptions } from "./adapter";
export {
  MOCK_A,
  MOCK_B,
  MOCK_C,
  MOCK_CAPABILITIES,
  MOCK_DEFINITIONS,
  type MockDefinition,
  mockConnection,
} from "./connections";
export { McpClient, McpError, type McpToolResult } from "./mcp-client";
export { parseMockCommand } from "./parse";
export {
  type MockApprovalRequest,
  MockCrashed,
  type MockDecision,
  MockFailed,
  MockInterrupted,
  type Scenario,
  type ScenarioContext,
} from "./scenario";
export { scenarios } from "./scenarios";
export { longText } from "./scenarios/long";
export { MockSession } from "./session";

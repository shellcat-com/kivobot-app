// @kivobot/bot-tools: KivoBot's MCP server for bots (master plan 4.7). One server named
// `kivobot` at /mcp; every engine loads it. Tool groups are files in `src/tools/`, listed in
// `src/tools/groups.ts`. Engine config builders are in `@kivobot/bot-tools/config`.

// The waiting rule, for tool groups that wait (T12, T20, T25).
export { laterNote, WAIT_LIMIT_MS, type WaitContext, Waiter } from "@kivobot/core/team";
export {
  type BotToolsServer,
  type BotToolsServerOptions,
  createBotToolsServer,
  SERVER_NAME,
} from "./server";
export {
  type BotToolsServices,
  defineTool,
  TOOL_GROUPS,
  type TokenInfo,
  type TokenScope,
  type ToolContext,
  type ToolDef,
  type ToolGroup,
  type ToolOutput,
} from "./tools";

// @kivobot/engine-acp/bridge: the stdio MCP bridge for ACP agents without HTTP MCP.
import { join } from "node:path";
import { helperCommand } from "@kivobot/engine-kit/app-bundle";

export { type BridgeOptions, runBridge } from "./bridge";

/** The bridge script. */
export const BRIDGE_SCRIPT = join(import.meta.dir, "main.ts");

/**
 * The command that starts the bridge, for `SessionContext.mcp.bridgeCommand`: this Bun with
 * the script, or the compiled daemon with its helper flag in the self-contained app (T53).
 */
export function bridgeCommand(): string[] {
  return helperCommand("acp-bridge", BRIDGE_SCRIPT);
}

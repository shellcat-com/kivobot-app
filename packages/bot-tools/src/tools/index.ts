import * as groups from "./groups";
import type { ToolGroup } from "./types";

// The tool registry: every group that `./groups.ts` exports.

export const TOOL_GROUPS: readonly ToolGroup[] = Object.values(groups);

export * from "./groups";
export * from "./types";

import type { Bot } from "@kivobot/contracts";
import type { Runtime } from "@kivobot/core";
import type { RunRecord } from "@kivobot/core/ports";
import type { TeamBus, ToolText } from "@kivobot/core/team";
import type { z } from "zod";

// The shape of one tool group. Each group is one file in this folder and one line in
// `./index.ts` (`TOOL_GROUPS`).

/** A session token's scope (master plan 4.7). */
export type TokenScope = "bot" | "helper";

/** What a token stands for. The daemon's token issuer keeps it in memory only. */
export interface TokenInfo {
  botId: string;
  sessionId: string;
  scope: TokenScope;
}

/** What the tools can reach. The daemon builds it once. */
export interface BotToolsServices {
  runtime: Runtime;
  /** Looks a bearer token up. null when it is unknown or revoked. */
  tokens: {
    lookup(token: string): TokenInfo | null;
    /**
     * True for a token revoked a moment ago: an engine that is closing may still send one
     * request with it. Still refused, but not a warning.
     */
    ended?(token: string): boolean;
  };
  /** Memory, the team bus, the user channel, and the waiter (`createTeamBus`). */
  bus: TeamBus;
  /**
   * How long a waiting tool may hold a call for this session, in milliseconds. Left out, it is
   * 4 minutes. 0 is for an engine that cannot hold a call (master plan 4.4).
   */
  holdMs?: (token: TokenInfo) => number | undefined;
}

/** One tool call: who made it, the run it belongs to, and the services. */
export interface ToolContext {
  token: TokenInfo;
  bot: Bot;
  /** The run active on the token's session, or null between turns. */
  run: RunRecord | null;
  /** Aborted when the engine gives up on the call. */
  signal: AbortSignal;
  holdMs: number | undefined;
  services: BotToolsServices;
}

/** A tool's result. `image` is for engines that take images in a tool result (M2, T42). */
export type ToolOutput = ToolText & { image?: { data: string; mimeType: string } };

export interface ToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

export interface ToolDef {
  name: string;
  title: string;
  /** Bots decide when to call a tool from this text, so it says when and when not to. */
  description: string;
  /** A strict object: unknown fields are refused. */
  input: z.ZodObject;
  annotations: ToolAnnotations;
  /**
   * The tool's results carry their own label, closing line, and size cap (an app's result,
   * 20,000 characters), so the server does not cut them at 8,000.
   */
  ownCap?: boolean;
  run(args: never, ctx: ToolContext): ToolOutput | Promise<ToolOutput>;
}

export interface ToolGroup {
  name: string;
  /** The token scopes that may list and call these tools. Every group in this build: `bot`. */
  scopes: readonly TokenScope[];
  tools: readonly ToolDef[];
}

/** Keeps a tool's argument type tied to its schema. */
export function defineTool<S extends z.ZodObject>(def: {
  name: string;
  title: string;
  description: string;
  input: S;
  annotations?: ToolAnnotations;
  ownCap?: boolean;
  run(args: z.output<S>, ctx: ToolContext): ToolOutput | Promise<ToolOutput>;
}): ToolDef {
  return {
    ...def,
    annotations: { openWorldHint: false, ...def.annotations },
    run: def.run as ToolDef["run"],
  };
}

export type { ToolText };

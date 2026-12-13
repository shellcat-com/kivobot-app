import type { AppToolEffect, AppToolInfo, MacAccess } from "@kivobot/contracts";

/** A tool's input schema, as the app sent it. JSON Schema. */
export type JsonSchema = Record<string, unknown>;

/** One tool an app offers, as its provider describes it. */
export interface AppToolDescriptor {
  /** The name the app knows the tool by. */
  name: string;
  title: string;
  description: string;
  inputSchema: JsonSchema;
  /** From the server's hints for an online app, or set by the provider of a This Mac app. */
  effect: AppToolEffect;
  /**
   * The tool sends mail or a message. It always asks first and can never be set to
   * Always allow (master plan 7.7).
   */
  alwaysAsk?: boolean;
}

/** What `AppProvider.status()` reports. */
export type ProviderStatus =
  | { state: "ready" }
  | { state: "needs_permission"; message: string }
  | { state: "not_available"; message: string };

/** One block of what a tool returned. The shape of MCP content blocks. */
export type AppContent = { type: string } & Record<string, unknown>;

/** What a tool call returned. */
export interface AppCallResult {
  /** The app says the call failed. The content explains why. */
  isError: boolean;
  content: AppContent[];
  structuredContent: Record<string, unknown> | null;
  /** The text blocks joined, with a short note for each block that is not text. */
  text: string;
}

/**
 * One app the gateway can use. Online apps, custom connectors, and This Mac apps all
 * implement it, so the rest of KivoBot treats them the same (master plan 4.17).
 */
export interface AppProvider {
  /** The app id, such as `notes` or `notion`. */
  readonly id: string;
  listTools(): Promise<AppToolDescriptor[]>;
  callTool(
    name: string,
    args: Record<string, unknown>,
    options?: { signal?: AbortSignal },
  ): Promise<AppCallResult>;
  status(): ProviderStatus | Promise<ProviderStatus>;
  /** Optional: tells the gateway when the tool list changes. Returns a function that stops it. */
  onToolsChanged?(listener: () => void): () => void;
  /** Optional: called when the app is disconnected and when the daemon stops. */
  close?(): Promise<void>;
  /** Optional (M2, T44): how Calendar or Reminders is reached, shown in the app's details. */
  access?(): MacAccess | null;
  /** Optional: tells the gateway when `access()` changes. Returns a function that stops it. */
  onAccessChanged?(listener: () => void): () => void;
  /**
   * Optional (T44): one plain line for the approval card of a call, such as the event a
   * change reaches and whether it reaches every repeat. Null to use the arguments. Reads only.
   */
  describeCall?(tool: string, args: Record<string, unknown>): Promise<string | null>;
}

/** A tool with its level, as the gateway returns it. */
export interface GatewayTool extends AppToolInfo {
  /** Null when the app is not reachable and the tool comes from the stored list. */
  inputSchema: JsonSchema | null;
}

export type AppGatewayErrorCode =
  /** No app, or no tool, with that name. */
  | "not_found"
  /** The request itself is wrong, such as a missing token. */
  | "invalid"
  /** The app is in the closed group, or a This Mac app has no provider yet. */
  | "not_available"
  /** The user has not connected the app. */
  | "not_connected"
  /** The sign-in expired or was revoked. The user must reconnect. */
  | "needs_reconnect"
  /** The app's server cannot be reached right now. KivoBot keeps trying. */
  | "unreachable"
  /** The app did not answer in time. */
  | "timeout"
  /** The user set this tool to Blocked. */
  | "blocked"
  /** The app's server refused the request. */
  | "refused";

/**
 * A failure the gateway reports. The message is plain English for the user or the bot and
 * never holds a token, a tool's arguments, or its result.
 */
export class AppGatewayError extends Error {
  constructor(
    readonly code: AppGatewayErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AppGatewayError";
  }
}

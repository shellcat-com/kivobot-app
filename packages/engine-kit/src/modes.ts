// The permission mode table of master plan 4.6, as data.
// Each adapter reads its own column and has a test that asserts the exact options it passes.
// This file belongs to the lead. An adapter task that finds a column does not behave as the
// table says reports it. It does not pick a different mapping on its own.

import type { PermissionMode } from "@kivobot/contracts";

/** The name every engine sees for KivoBot's own tools. They never raise an engine card (4.7). */
export const KIVOBOT_TOOLS_PATTERN = "mcp__kivobot__*";

// ---- Claude Code ----

export type ClaudeModeSettings = {
  /** The Agent SDK's `permissionMode`. */
  permissionMode: "dontAsk" | "default" | "acceptEdits" | "bypassPermissions";
  /** Tools allowed without asking. KivoBot's own tools are in every list. */
  allowedTools: readonly string[];
  /** Pass a `canUseTool` callback, so what the mode does not settle becomes a card. */
  canUseTool: boolean;
  /** Run commands in the SDK's sandbox. */
  sandbox: boolean;
  /** Let a command that runs inside the sandbox go ahead without a card. */
  allowSandboxedCommands: boolean;
};

// ---- Codex ----

export type CodexModeSettings = {
  /** The app-server's sandbox mode for the thread. */
  sandbox: "read-only" | "workspace-write" | "danger-full-access";
  /** The app-server's approval policy for the thread. */
  approvalPolicy: "never" | "on-request";
};

// ---- OpenCode through ACP ----

export type OpenCodePermission = "allow" | "ask" | "deny";

export type OpenCodeModeSettings = {
  /** The three keys of OpenCode's permission block that the table sets. */
  edit: OpenCodePermission;
  bash: OpenCodePermission;
  webfetch: OpenCodePermission;
  /** Full auto only: set every permission to `allow`, not just the three above. */
  allowEverything: boolean;
};

// ---- Any other ACP agent ----

/** What the adapter does with a `session/request_permission`. */
export type AcpAnswer =
  /** Answer the agent with its allow option, without a card. */
  | "allow"
  /** Answer the agent with its reject option, without a card. */
  | "reject"
  /** Show a card and answer with what the user picks. */
  | "card"
  /** Allow when every path the call touches is inside the bot's folder. Otherwise show a card. */
  | "allow_inside_workspace";

export type AcpModeSettings = {
  /** For a tool call whose ACP kind changes files. See `ACP_EDIT_KINDS`. */
  edit: AcpAnswer;
  /** For a tool call whose ACP kind runs a command. See `ACP_EXECUTE_KINDS`. */
  execute: AcpAnswer;
  /** For every other request. */
  other: AcpAnswer;
};

/** The ACP tool call kinds that count as "edit kinds" in the table. */
export const ACP_EDIT_KINDS = ["edit", "delete", "move"] as const;
/** The ACP tool call kinds that count as "execute kinds" in the table. */
export const ACP_EXECUTE_KINDS = ["execute"] as const;

// ---- The table ----

export type ModeRow = {
  claude: ClaudeModeSettings;
  codex: CodexModeSettings;
  opencode: OpenCodeModeSettings;
  acp: AcpModeSettings;
};

export type ModeEngine = keyof ModeRow;

export const MODE_ENGINES = [
  "claude",
  "codex",
  "opencode",
  "acp",
] as const satisfies ReadonlyArray<ModeEngine>;

export const MODE_TABLE = {
  // Can read and look things up. Cannot change anything.
  read_only: {
    claude: {
      permissionMode: "dontAsk",
      allowedTools: ["Read", "Glob", "Grep", "WebFetch", "WebSearch", KIVOBOT_TOOLS_PATTERN],
      canUseTool: false,
      sandbox: true,
      allowSandboxedCommands: false,
    },
    codex: { sandbox: "read-only", approvalPolicy: "never" },
    opencode: { edit: "deny", bash: "deny", webfetch: "allow", allowEverything: false },
    acp: { edit: "reject", execute: "reject", other: "card" },
  },
  // The default. Asks before edits, commands, and network use.
  ask: {
    claude: {
      permissionMode: "default",
      allowedTools: [KIVOBOT_TOOLS_PATTERN],
      canUseTool: true,
      sandbox: true,
      allowSandboxedCommands: false,
    },
    codex: { sandbox: "read-only", approvalPolicy: "on-request" },
    opencode: { edit: "ask", bash: "ask", webfetch: "ask", allowEverything: false },
    acp: { edit: "card", execute: "card", other: "card" },
  },
  // Edits inside the bot's folder without asking. Asks for the rest.
  auto_edit: {
    claude: {
      permissionMode: "acceptEdits",
      allowedTools: [KIVOBOT_TOOLS_PATTERN],
      canUseTool: true,
      sandbox: true,
      allowSandboxedCommands: true,
    },
    codex: { sandbox: "workspace-write", approvalPolicy: "on-request" },
    opencode: { edit: "allow", bash: "ask", webfetch: "allow", allowEverything: false },
    acp: { edit: "allow_inside_workspace", execute: "card", other: "card" },
  },
  // No questions. Off by default, per bot, behind a warning.
  full_auto: {
    claude: {
      permissionMode: "bypassPermissions",
      allowedTools: [KIVOBOT_TOOLS_PATTERN],
      canUseTool: false,
      sandbox: false,
      allowSandboxedCommands: false,
    },
    codex: { sandbox: "danger-full-access", approvalPolicy: "never" },
    opencode: { edit: "allow", bash: "allow", webfetch: "allow", allowEverything: true },
    acp: { edit: "allow", execute: "allow", other: "allow" },
  },
} as const satisfies Record<PermissionMode, ModeRow>;

/** The settings for one engine in one mode. */
export function modeFor<E extends ModeEngine>(engine: E, mode: PermissionMode): ModeRow[E] {
  return MODE_TABLE[mode][engine];
}

/**
 * True when the settings start the engine with no permission checks at all.
 * Only Full auto may do that (master plan 4.4, rule 5).
 */
export function isBypass(engine: ModeEngine, mode: PermissionMode): boolean {
  const row = MODE_TABLE[mode];
  switch (engine) {
    case "claude":
      return row.claude.permissionMode === "bypassPermissions";
    case "codex":
      return row.codex.sandbox === "danger-full-access";
    case "opencode":
      return row.opencode.allowEverything;
    case "acp":
      return row.acp.edit === "allow" && row.acp.execute === "allow" && row.acp.other === "allow";
  }
}

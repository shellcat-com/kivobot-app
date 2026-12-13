// The ACP presets of this build, as data (master plan 4.4). A preset says how to start one ACP
// agent, how it signs in, where its model list comes from, and how it gets the bot prompt.
// Only OpenCode is tested on this Mac. Cursor and Grok Build are built from their documents,
// and so are the presets T40 added (more-presets.ts).

import { ACP_PRESET_IDS, type AcpPresetId, type ModelInfo } from "@kivobot/contracts";
import type { SessionContext } from "@kivobot/engine-kit";
import { MORE_PRESETS } from "./more-presets";
import {
  buildOpenCodeConfig,
  NO_PROJECT_INSTRUCTIONS,
  OPENCODE_BOT_ENV,
  OPENCODE_DROP_ENV,
} from "./opencode/config";
import { listOpenCodeModels } from "./opencode/models";

export type PresetId = AcpPresetId;

/** What a preset needs to start one session. */
export interface PresetSessionInput {
  ctx: SessionContext;
  /** The user's MCP server names that must be off in this session (OpenCode only). */
  disabledMcp: readonly string[];
  /** The port for the agent's own local server, when the preset runs one. */
  port: number | null;
  /** The password for that server. A secret. */
  serverPassword: string | null;
}

export interface ModelsInput {
  binaryPath: string;
  env: Record<string, string>;
  timeoutMs: number;
}

export interface AcpPreset {
  id: PresetId;
  /** The name shown in Providers. */
  label: string;
  /** The binary looked up on PATH when the user chose none. */
  command: string;
  /** The subcommand that starts the ACP agent, before any other word: `acp`. May be empty. */
  subcommand: string[];
  /**
   * The preset's own flags. They go after the user's launch arguments (T40), so a word the user
   * adds cannot become a value of one of them, and the last one given wins. The first one is
   * the one whose loss fails closed: if a user flag takes it as its value, the agent does not
   * start in ACP mode, or (OpenCode) KivoBot's MCP check cannot run and the session stops.
   */
  args(input: PresetSessionInput): string[];
  /** Extra environment for the agent process. */
  env(input: PresetSessionInput): Record<string, string>;
  /** Variables removed from the agent's environment, because they would undo KivoBot's settings. */
  dropEnv: string[];
  /** Reads the model list at call time. Empty when the preset has no list outside a session. */
  models(input: ModelsInput): Promise<ModelInfo[]>;
  /**
   * How the bot prompt reaches the agent. `agent_prompt`: through the preset's own config hook.
   * `first_prompt`: as a context block in the first prompt of each session (master plan 4.12).
   */
  instructionsDelivery: "agent_prompt" | "first_prompt";
  /**
   * `config`: the preset puts the KivoBot MCP server in its own config, with the 5-minute
   * call limit. `session`: it goes in the `mcpServers` list of `session/new`.
   */
  mcpDelivery: "config" | "session";
  /** The engine's own sign-in command, run in the sign-in terminal. */
  signIn: string[];
  /** Plain steps shown in Providers when the binary is not found. */
  installSteps: string[];
  /**
   * The ACP auth method the adapter may call when the agent answers `auth_required`. Only a
   * method that checks stored credentials and never starts a sign-in. null: never call one,
   * report "needs sign-in" instead.
   */
  authMethodId: string | null;
  /** Versions run on this Mac at build time. Empty for an untested preset. */
  testedVersions: string[];
  /** False for a preset nobody has run yet. Providers shows it as untested. */
  tested: boolean;
  /** Ask the agent's own local server which MCP servers the session loaded (OpenCode only). */
  checksForeignMcp: boolean;
  /**
   * True when the preset's own config applies the bot's mode, so every permission request
   * that still arrives becomes a card. False: the adapter applies the `acp` column of modes.ts.
   */
  appliesModeItself: boolean;
  /** How the agent names KivoBot's tools. A permission request for one is allowed at once. */
  ownToolPrefixes: string[];
  /** The arguments that print the version. null: the agent has none (a custom agent). */
  versionArgs: string[] | null;
  /**
   * A quick check that this version has its ACP command, run before the handshake. Some
   * programs take an unknown subcommand as a prompt and start working instead of failing, so
   * the handshake would hang until the time limit (and might start a real session). `helpArgs`
   * print the program's commands; `mustMatch` finds the ACP one in that text. Leave it out
   * when the program fails fast on an unknown subcommand.
   */
  acpSupport?: { helpArgs: string[]; mustMatch: RegExp };
  /**
   * How the user's own MCP servers are kept out of a bot's session (T40). `config`: the
   * preset's config turns each one off and checks (OpenCode). `flags`: launch flags allow
   * KivoBot's server only. `none`: no documented way, or one nobody has run yet (Goose), so
   * Providers says so.
   */
  mcpIsolation: "config" | "flags" | "none";
  /** Variables KivoBot sets or removes itself. Refused as user variables (T40). */
  reservedEnv: string[];
  /** Flags that skip the agent's permission questions. Refused in launch arguments (T40). */
  refusedArgs: string[];
  /** Flag values that do the same, such as `--approval-mode yolo`. */
  refusedValues?: Record<string, string[]>;
  /** Flags KivoBot sets itself. Refused in launch arguments, so they cannot undo isolation. */
  reservedArgs: string[];
  /** The agent's own documentation, for Providers. */
  docsUrl: string;
}

const opencode: AcpPreset = {
  id: "opencode",
  label: "OpenCode",
  command: "opencode",
  subcommand: ["acp"],
  // --pure: the user's global plugins do not load (master plan 4.4, rule 3). --port first: a
  // session without it fails its MCP check and stops.
  args: ({ ctx, port }) => [
    ...(port !== null ? ["--port", String(port), "--hostname", "127.0.0.1"] : []),
    "--pure",
    "--cwd",
    ctx.cwd,
  ],
  env: (input) => ({
    OPENCODE_CONFIG_CONTENT: JSON.stringify(
      buildOpenCodeConfig({
        mode: input.ctx.mode,
        model: input.ctx.model,
        instructions: input.ctx.instructions,
        mcp: input.ctx.mcp,
        disabledMcp: input.disabledMcp,
      }),
    ),
    ...(input.serverPassword ? { OPENCODE_SERVER_PASSWORD: input.serverPassword } : {}),
    ...OPENCODE_BOT_ENV,
    ...(input.ctx.loadProjectInstructions ? {} : NO_PROJECT_INSTRUCTIONS),
  }),
  dropEnv: [...OPENCODE_DROP_ENV],
  models: listOpenCodeModels,
  instructionsDelivery: "agent_prompt",
  mcpDelivery: "config",
  signIn: ["opencode", "auth", "login"],
  installSteps: [
    "Install OpenCode 1: npm install -g opencode-ai@1",
    "Free models work without signing in. Run opencode auth login to add a provider.",
  ],
  authMethodId: "opencode-login",
  testedVersions: ["1.19.5"],
  tested: true,
  checksForeignMcp: true,
  appliesModeItself: true,
  ownToolPrefixes: ["kivobot_"],
  versionArgs: ["--version"],
  mcpIsolation: "config",
  reservedEnv: [
    "OPENCODE_CONFIG_CONTENT",
    "OPENCODE_SERVER_PASSWORD",
    ...Object.keys(OPENCODE_BOT_ENV),
    ...Object.keys(NO_PROJECT_INSTRUCTIONS),
    ...OPENCODE_DROP_ENV,
  ],
  refusedArgs: [],
  reservedArgs: ["--pure", "--cwd", "--port", "--hostname"],
  docsUrl: "https://opencode.ai/docs/acp/",
};

const cursor: AcpPreset = {
  id: "cursor",
  label: "Cursor CLI",
  command: "agent",
  subcommand: ["acp"],
  args: () => [],
  env: () => ({}),
  dropEnv: [],
  models: async () => [],
  instructionsDelivery: "first_prompt",
  mcpDelivery: "session",
  signIn: ["agent", "login"],
  installSteps: [
    "Install the Cursor CLI: curl https://cursor.com/install -fsS | bash",
    "Add ~/.local/bin to your PATH, then check it with agent --version.",
    "Sign in with agent login.",
  ],
  // Cursor advertises `cursor_login`, which may open a browser. KivoBot never starts a sign-in.
  authMethodId: null,
  testedVersions: [],
  tested: false,
  checksForeignMcp: false,
  appliesModeItself: false,
  // Not known until someone runs it. Until then KivoBot's tools follow the mode like any other.
  ownToolPrefixes: [],
  versionArgs: ["--version"],
  mcpIsolation: "none",
  reservedEnv: [],
  refusedArgs: ["--force", "-f"],
  reservedArgs: [],
  docsUrl: "https://cursor.com/docs/cli/overview",
};

const grok: AcpPreset = {
  id: "grok",
  label: "Grok Build",
  command: "grok",
  subcommand: ["agent", "stdio"],
  args: () => [],
  env: () => ({}),
  dropEnv: [],
  models: async () => [],
  instructionsDelivery: "first_prompt",
  mcpDelivery: "session",
  signIn: ["grok", "login"],
  installSteps: [
    "Install Grok Build with the installer on docs.x.ai/build, or npm install -g @xai-official/grok.",
    "Check it with grok --version, then sign in with grok login.",
  ],
  authMethodId: null,
  testedVersions: [],
  tested: false,
  checksForeignMcp: false,
  appliesModeItself: false,
  // Not known until someone runs it. Until then KivoBot's tools follow the mode like any other.
  ownToolPrefixes: [],
  versionArgs: ["--version"],
  mcpIsolation: "none",
  reservedEnv: [],
  refusedArgs: [],
  reservedArgs: [],
  docsUrl: "https://docs.x.ai/build",
};

export const PRESETS: Record<PresetId, AcpPreset> = { opencode, cursor, grok, ...MORE_PRESETS };
export const PRESET_IDS = ACP_PRESET_IDS;

export function isPresetId(value: unknown): value is PresetId {
  return typeof value === "string" && (PRESET_IDS as readonly string[]).includes(value);
}

export function presetFor(id: string | null): AcpPreset {
  if (!isPresetId(id)) throw new Error(`Unknown ACP preset: ${String(id)}`);
  return PRESETS[id];
}

// The ACP presets added in M2 (T40), as data, and the custom agent. Each one was built from its
// program's own documentation, checked 2026-11-23 (sources in the T40 handoff). None of these
// programs is installed on the Mac this was built on, except Antigravity CLI 1.0.3, which has
// no `acp` command yet. So every preset here is untested.
//
// How each keeps the user's own MCP servers out of a bot's session:
//   Gemini CLI   --allowed-mcp-server-names kivobot, and --extensions none
//   Qwen Code    --safe-mode: the user's servers, extensions, hooks, and skills stay off;
//                servers from session/new still load
//   Copilot CLI  --disable-builtin-mcps only. Its docs turn off the user's servers one name at
//                a time, and KivoBot does not open the user's config files to read the names
//   Kimi Code, Kiro CLI, Antigravity CLI, Hermes Agent, a custom agent: no documented way
//   Goose        its source reads `_meta.enabledExtensions`, but nobody has run that, so none
//
// Every preset that has a flag or variable that skips permission questions lists it, so
// Providers refuses it in launch arguments and variables.

import { KIVOBOT_SERVER } from "./opencode/config";
import type { AcpPreset } from "./presets";

/** What every preset added here shares: KivoBot reaches it through ACP itself. */
const ACP_DEFAULTS = {
  dropEnv: [] as string[],
  models: async () => [],
  instructionsDelivery: "first_prompt",
  mcpDelivery: "session",
  authMethodId: null,
  testedVersions: [] as string[],
  tested: false,
  checksForeignMcp: false,
  appliesModeItself: false,
  // Not known until someone runs it. Until then KivoBot's tools follow the mode like any other.
  ownToolPrefixes: [] as string[],
  versionArgs: ["--version"],
  reservedEnv: [] as string[],
} satisfies Partial<AcpPreset>;

const gemini: AcpPreset = {
  ...ACP_DEFAULTS,
  id: "gemini",
  label: "Gemini CLI",
  command: "gemini",
  subcommand: [],
  // `=` forms, last: both are lists, and a word after the plain form would join the list.
  args: () => ["--acp", `--allowed-mcp-server-names=${KIVOBOT_SERVER}`, "--extensions=none"],
  env: () => ({}),
  signIn: ["gemini"],
  installSteps: [
    "Install Gemini CLI: npm install -g @google/gemini-cli",
    "Run gemini in Terminal once and choose how to sign in, or save GEMINI_API_KEY in Providers.",
  ],
  mcpIsolation: "flags",
  refusedArgs: ["--yolo", "-y", "--allowed-tools"],
  refusedValues: { "--approval-mode": ["yolo", "auto_edit", "auto-edit"] },
  reservedArgs: ["--acp", "--experimental-acp", "--allowed-mcp-server-names", "--extensions", "-e"],
  docsUrl: "https://geminicli.com/docs/cli/acp-mode/",
};

const goose: AcpPreset = {
  ...ACP_DEFAULTS,
  id: "goose",
  label: "Goose",
  command: "goose",
  subcommand: ["acp"],
  args: () => [],
  // Goose approves every tool call by default (GOOSE_MODE=auto). `approve` asks first, so each
  // request becomes a KivoBot card or follows the bot's mode.
  env: () => ({ GOOSE_MODE: "approve" }),
  dropEnv: ["GOOSE_MODE"],
  reservedEnv: ["GOOSE_MODE"],
  signIn: ["goose", "configure"],
  installSteps: [
    "Install Goose: curl -fsSL https://github.com/aaif-goose/goose/releases/download/stable/download_cli.sh | CONFIGURE=false bash",
    "Run goose configure to choose a provider and save its key.",
  ],
  // Goose's source reads `_meta.enabledExtensions` on session/new, which could keep the user's
  // extensions out. Nobody has run that against a real Goose, so KivoBot does not rely on it
  // and Providers says the user's servers may load (T40 review).
  mcpIsolation: "none",
  refusedArgs: [],
  reservedArgs: [],
  docsUrl: "https://goose-docs.ai/docs/guides/acp-clients",
};

const qwen: AcpPreset = {
  ...ACP_DEFAULTS,
  id: "qwen",
  label: "Qwen Code",
  command: "qwen",
  subcommand: [],
  args: () => ["--acp", "--safe-mode"],
  env: () => ({}),
  signIn: ["qwen"],
  installSteps: [
    "Install Qwen Code: npm install -g @qwen-code/qwen-code@latest",
    "Run qwen in Terminal and type /auth to sign in, or save OPENAI_API_KEY in Providers.",
  ],
  mcpIsolation: "flags",
  refusedArgs: ["--yolo", "-y", "--allowed-tools"],
  refusedValues: { "--approval-mode": ["yolo", "auto", "auto-edit", "auto_edit"] },
  reservedArgs: [
    "--acp",
    "--experimental-acp",
    "--safe-mode",
    "--allowed-mcp-server-names",
    "--mcp-config",
  ],
  docsUrl: "https://qwenlm.github.io/qwen-code-docs/en/users/configuration/settings/",
};

const kimi: AcpPreset = {
  ...ACP_DEFAULTS,
  id: "kimi",
  label: "Kimi Code",
  command: "kimi",
  subcommand: ["acp"],
  args: () => [],
  env: () => ({ KIMI_CODE_NO_AUTO_UPDATE: "1" }),
  reservedEnv: ["KIMI_CODE_NO_AUTO_UPDATE"],
  signIn: ["kimi", "login"],
  installSteps: [
    "Install Kimi Code: npm install -g @moonshot-ai/kimi-code",
    "Check it with kimi --version, then sign in with kimi login.",
  ],
  mcpIsolation: "none",
  refusedArgs: ["--yolo", "-y", "--yes", "--auto-approve", "--auto"],
  reservedArgs: [],
  docsUrl: "https://moonshotai.github.io/kimi-code/en/reference/kimi-command.html",
};

const copilot: AcpPreset = {
  ...ACP_DEFAULTS,
  id: "copilot",
  label: "GitHub Copilot CLI",
  command: "copilot",
  subcommand: [],
  args: () => ["--acp", "--stdio", "--disable-builtin-mcps"],
  env: () => ({ COPILOT_AUTO_UPDATE: "false" }),
  dropEnv: ["COPILOT_ALLOW_ALL"],
  reservedEnv: ["COPILOT_ALLOW_ALL", "COPILOT_AUTO_UPDATE"],
  signIn: ["copilot", "login"],
  installSteps: [
    "Install GitHub Copilot CLI: npm install -g @github/copilot",
    "Check it with copilot version, then sign in with copilot login.",
  ],
  versionArgs: ["version"],
  mcpIsolation: "none",
  refusedArgs: [
    "--allow-all-tools",
    "--allow-all-paths",
    "--allow-all-urls",
    "--allow-all",
    "--allow-tool",
    "--allow-url",
    "--yolo",
    "--autopilot",
  ],
  reservedArgs: [
    "--acp",
    "--stdio",
    "--port",
    "--disable-builtin-mcps",
    "--additional-mcp-config",
    "--enable-builtin-mcps",
  ],
  docsUrl: "https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server",
};

const kiro: AcpPreset = {
  ...ACP_DEFAULTS,
  id: "kiro",
  label: "Kiro CLI",
  command: "kiro-cli",
  subcommand: ["acp"],
  args: () => [],
  env: () => ({}),
  signIn: ["kiro-cli", "login"],
  installSteps: [
    "Install Kiro CLI: curl -fsSL https://cli.kiro.dev/install | bash",
    "Check it with kiro-cli --version, then sign in with kiro-cli login.",
  ],
  mcpIsolation: "none",
  refusedArgs: ["--trust-all-tools", "-a", "--trust-tools"],
  reservedArgs: [],
  docsUrl: "https://kiro.dev/docs/cli/acp/",
};

const antigravity: AcpPreset = {
  ...ACP_DEFAULTS,
  id: "antigravity",
  label: "Antigravity CLI",
  command: "agy",
  subcommand: ["acp"],
  // Antigravity CLI 1.0.3 has no `acp` command and does not fail on one: `agy acp` hangs.
  // Its `--help` lists its subcommands, so look for `acp` there first.
  acpSupport: { helpArgs: ["--help"], mustMatch: /^\s+acp\b/m },
  args: () => [],
  env: () => ({ AGY_CLI_DISABLE_AUTO_UPDATE: "true" }),
  reservedEnv: ["AGY_CLI_DISABLE_AUTO_UPDATE"],
  signIn: ["agy", "acp", "--login"],
  installSteps: [
    "Install Antigravity CLI: curl -fsSL https://antigravity.google/cli/install.sh | bash",
    "Check it with agy --version, then sign in with agy acp --login.",
  ],
  mcpIsolation: "none",
  refusedArgs: ["--dangerously-skip-permissions"],
  refusedValues: { "--mode": ["auto"] },
  reservedArgs: [],
  docsUrl: "https://antigravity.google/docs/cli/acp.md",
};

const hermes: AcpPreset = {
  ...ACP_DEFAULTS,
  id: "hermes",
  label: "Hermes Agent",
  command: "hermes",
  subcommand: ["acp"],
  args: () => [],
  env: () => ({}),
  dropEnv: ["HERMES_YOLO_MODE", "HERMES_ACCEPT_HOOKS"],
  reservedEnv: ["HERMES_YOLO_MODE", "HERMES_ACCEPT_HOOKS"],
  signIn: ["hermes", "setup"],
  installSteps: [
    "Install Hermes Agent: curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash",
    "Check it with hermes --version, then set it up with hermes setup.",
  ],
  mcpIsolation: "none",
  refusedArgs: ["--yolo", "--accept-hooks"],
  reservedArgs: [],
  docsUrl: "https://hermes-agent.nousresearch.com/docs/user-guide/features/acp",
};

/**
 * An agent the user describes in Providers: the program is the connection's binary path, the
 * arguments are its launch arguments, and the working folder is where it starts. KivoBot knows
 * nothing else about it, so it gets only what ACP itself promises.
 */
const custom: AcpPreset = {
  ...ACP_DEFAULTS,
  id: "custom",
  label: "Custom agent",
  command: "",
  subcommand: [],
  args: () => [],
  env: () => ({}),
  signIn: [],
  installSteps: [
    "Give the full path to a program that speaks the Agent Client Protocol over stdio.",
  ],
  versionArgs: null,
  mcpIsolation: "none",
  refusedArgs: [],
  reservedArgs: [],
  docsUrl: "https://agentclientprotocol.com/",
};

export const MORE_PRESETS = {
  gemini,
  goose,
  qwen,
  kimi,
  copilot,
  kiro,
  antigravity,
  hermes,
  custom,
} as const;

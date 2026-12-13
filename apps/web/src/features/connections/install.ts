import type { Connection } from "@kivobot/contracts";

// How to install each provider of this build, as the page shows it. The daemon's list is
// @kivobot/connections/install (the web app cannot import it); the commands here match it.
// A provider without a command shows only the words.

export interface InstallInfo {
  command: string | null;
  /** The program's own documentation. */
  docsUrl: string | null;
}

const BY_KEY: Record<string, InstallInfo> = {
  claude: {
    command: "npm install -g @anthropic-ai/claude-code",
    docsUrl: "https://code.claude.com/docs/en/setup",
  },
  codex: {
    command: "npm install -g @openai/codex",
    docsUrl: "https://developers.openai.com/codex/cli",
  },
  opencode: { command: "npm install -g opencode-ai@1", docsUrl: "https://opencode.ai/docs" },
  cursor: {
    command: "curl https://cursor.com/install -fsS | bash",
    docsUrl: "https://cursor.com/docs/cli/overview",
  },
  grok: { command: null, docsUrl: "https://docs.x.ai/build" },
  gemini: {
    command: "npm install -g @google/gemini-cli",
    docsUrl: "https://geminicli.com/docs/cli/acp-mode/",
  },
  goose: {
    command:
      "curl -fsSL https://github.com/aaif-goose/goose/releases/download/stable/download_cli.sh | CONFIGURE=false bash",
    docsUrl: "https://goose-docs.ai/docs/guides/acp-clients",
  },
  qwen: {
    command: "npm install -g @qwen-code/qwen-code@latest",
    docsUrl: "https://qwenlm.github.io/qwen-code-docs/en/users/configuration/settings/",
  },
  kimi: {
    command: "npm install -g @moonshot-ai/kimi-code",
    docsUrl: "https://moonshotai.github.io/kimi-code/en/guides/getting-started.html",
  },
  copilot: {
    command: "npm install -g @github/copilot",
    docsUrl: "https://docs.github.com/en/copilot/reference/copilot-cli-reference/acp-server",
  },
  kiro: {
    command: "curl -fsSL https://cli.kiro.dev/install | bash",
    docsUrl: "https://kiro.dev/docs/cli/acp/",
  },
  antigravity: {
    command: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
    docsUrl: "https://antigravity.google/docs/cli/acp.md",
  },
  hermes: {
    command: "curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash",
    docsUrl: "https://hermes-agent.nousresearch.com/docs/user-guide/features/acp",
  },
};

export function installInfo(c: Pick<Connection, "kind" | "preset">): InstallInfo {
  return BY_KEY[c.preset ?? c.kind] ?? { command: null, docsUrl: null };
}

/** The providers of this build, in the order Add provider lists them. */
export const BUILD_PRESETS = [
  { preset: "claude", label: "Claude Code" },
  { preset: "codex", label: "Codex" },
  { preset: "opencode", label: "OpenCode" },
  { preset: "cursor", label: "Cursor CLI" },
  { preset: "grok", label: "Grok Build" },
  { preset: "gemini", label: "Gemini CLI" },
  { preset: "goose", label: "Goose" },
  { preset: "qwen", label: "Qwen Code" },
  { preset: "kimi", label: "Kimi Code" },
  { preset: "copilot", label: "GitHub Copilot CLI" },
  { preset: "kiro", label: "Kiro CLI" },
  { preset: "antigravity", label: "Antigravity CLI" },
  { preset: "hermes", label: "Hermes Agent" },
] as const;

/** The preset key a connection was made from. */
export function presetOf(c: Pick<Connection, "kind" | "preset">): string {
  return c.preset ?? c.kind;
}

/**
 * ACP presets that cannot keep the user's own MCP servers out of a bot's session, because the
 * program documents no way to (T40). Providers says so. A custom agent is in this list too.
 */
export const NO_MCP_ISOLATION: readonly string[] = [
  "cursor",
  "grok",
  // Goose's way is in its source only and has not run against a real Goose (T40 review).
  "goose",
  "kimi",
  "kiro",
  "antigravity",
  "hermes",
  "custom",
];

/** Splits launch arguments typed as one line. Quotes keep spaces: `--name "My agent"`. */
export function splitArgs(text: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  for (const match of text.matchAll(re)) {
    const value = match[1] ?? match[2] ?? match[3] ?? "";
    if (value !== "") out.push(value);
  }
  return out;
}

/** Arguments as one line, with quotes around any that hold a space. */
export function joinArgs(args: readonly string[]): string {
  return args.map((a) => (/\s/.test(a) ? `"${a}"` : a)).join(" ");
}

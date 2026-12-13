// How to install each engine, as data for the Providers row of a missing engine
// (master plan 4.11). Plain data with no imports, so the web app can import it too.
// The ACP steps repeat the presets' own `installSteps`; a test keeps the two equal.

export interface InstallSteps {
  /** The one command that installs the engine. */
  command: string;
  /** The engine's own install page. */
  docsUrl: string;
  /** Plain steps, in order. */
  steps: string[];
}

export const INSTALL_STEPS: Readonly<Record<string, InstallSteps>> = {
  claude: {
    command: "curl -fsSL https://claude.ai/install.sh | bash",
    docsUrl: "https://code.claude.com/docs/en/setup",
    steps: [
      "Install Claude Code: curl -fsSL https://claude.ai/install.sh | bash",
      "Check it with claude --version, then sign in with claude auth login.",
    ],
  },
  codex: {
    command: "npm install -g @openai/codex",
    docsUrl: "https://developers.openai.com/codex/cli",
    steps: [
      "Install Codex: npm install -g @openai/codex",
      "Check it with codex --version, then sign in with codex login.",
    ],
  },
  opencode: {
    command: "npm install -g opencode-ai@1",
    docsUrl: "https://opencode.ai/docs",
    steps: [
      "Install OpenCode 1: npm install -g opencode-ai@1",
      "Free models work without signing in. Run opencode auth login to add a provider.",
    ],
  },
  cursor: {
    command: "curl https://cursor.com/install -fsS | bash",
    docsUrl: "https://cursor.com/docs/cli/overview",
    steps: [
      "Install the Cursor CLI: curl https://cursor.com/install -fsS | bash",
      "Add ~/.local/bin to your PATH, then check it with agent --version.",
      "Sign in with agent login.",
    ],
  },
  grok: {
    command: "npm install -g @xai-official/grok",
    docsUrl: "https://docs.x.ai/build",
    steps: [
      "Install Grok Build with the installer on docs.x.ai/build, or npm install -g @xai-official/grok.",
      "Check it with grok --version, then sign in with grok login.",
    ],
  },
  // T40. Each from the program's own install page, checked 2026-11-23.
  gemini: {
    command: "npm install -g @google/gemini-cli",
    docsUrl: "https://geminicli.com/docs/get-started/installation/",
    steps: [
      "Install Gemini CLI: npm install -g @google/gemini-cli",
      "Run gemini in Terminal once and choose how to sign in, or save GEMINI_API_KEY in Providers.",
    ],
  },
  goose: {
    command:
      "curl -fsSL https://github.com/aaif-goose/goose/releases/download/stable/download_cli.sh | CONFIGURE=false bash",
    docsUrl: "https://goose-docs.ai/docs/getting-started/installation",
    steps: [
      "Install Goose: curl -fsSL https://github.com/aaif-goose/goose/releases/download/stable/download_cli.sh | CONFIGURE=false bash",
      "Run goose configure to choose a provider and save its key.",
    ],
  },
  qwen: {
    command: "npm install -g @qwen-code/qwen-code@latest",
    docsUrl: "https://github.com/QwenLM/qwen-code",
    steps: [
      "Install Qwen Code: npm install -g @qwen-code/qwen-code@latest",
      "Run qwen in Terminal and type /auth to sign in, or save OPENAI_API_KEY in Providers.",
    ],
  },
  kimi: {
    command: "npm install -g @moonshot-ai/kimi-code",
    docsUrl: "https://moonshotai.github.io/kimi-code/en/guides/getting-started.html",
    steps: [
      "Install Kimi Code: npm install -g @moonshot-ai/kimi-code",
      "Check it with kimi --version, then sign in with kimi login.",
    ],
  },
  copilot: {
    command: "npm install -g @github/copilot",
    docsUrl:
      "https://docs.github.com/en/copilot/how-tos/copilot-cli/set-up-copilot-cli/install-copilot-cli",
    steps: [
      "Install GitHub Copilot CLI: npm install -g @github/copilot",
      "Check it with copilot version, then sign in with copilot login.",
    ],
  },
  kiro: {
    command: "curl -fsSL https://cli.kiro.dev/install | bash",
    docsUrl: "https://kiro.dev/docs/getting-started/installation/",
    steps: [
      "Install Kiro CLI: curl -fsSL https://cli.kiro.dev/install | bash",
      "Check it with kiro-cli --version, then sign in with kiro-cli login.",
    ],
  },
  antigravity: {
    command: "curl -fsSL https://antigravity.google/cli/install.sh | bash",
    docsUrl: "https://antigravity.google/docs/getting-started?tab=cli",
    steps: [
      "Install Antigravity CLI: curl -fsSL https://antigravity.google/cli/install.sh | bash",
      "Check it with agy --version, then sign in with agy acp --login.",
    ],
  },
  hermes: {
    command: "curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash",
    docsUrl: "https://hermes-agent.nousresearch.com/docs/getting-started/installation",
    steps: [
      "Install Hermes Agent: curl -fsSL https://hermes-agent.nousresearch.com/install.sh | bash",
      "Check it with hermes --version, then set it up with hermes setup.",
    ],
  },
  custom: {
    command: "",
    docsUrl: "https://agentclientprotocol.com/",
    steps: ["Give the full path to a program that speaks the Agent Client Protocol over stdio."],
  },
};

/** The install steps for a connection id, or null when there are none (a mock). */
export function installStepsFor(id: string): InstallSteps | null {
  return INSTALL_STEPS[id] ?? null;
}

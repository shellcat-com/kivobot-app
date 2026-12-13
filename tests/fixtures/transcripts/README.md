# Engine transcripts

Recorded from the real engines on this Mac by task T02. Adapters replay them in their tests
through `replay()` from `@kivobot/engine-kit/replay`.

Each file is JSON Lines. One line per message:

| Field | Meaning |
|---|---|
| `t` | Milliseconds since the first line of the file |
| `dir` | `in`: the engine sent it. `out`: KivoBot sent it. `note`: a remark from the recorder, such as what the test MCP server saw |
| `msg` | The message as it crossed the wire, after redaction |

Redaction: the home folder is `/Users/dev`, email addresses are `dev@example.com`, the MCP
bearer token is `test-token`, and account ids are `<redacted>`. Plan and rate-limit details
(`planType`, `rate_limit_info`) are `<redacted>` too. The account's claude.ai connectors are
left out of the Claude `system/init` message: servers with source `claudeai` and tools named
`mcp__claude_ai_*`. `redactValue` in `packages/engine-kit/src/replay/redact.ts` applies all of this.

The `note` lines that start with `mcp` come from the spike's test MCP server (`spikes/lib/mcp-server.ts`),
which offers two tools: `echo` and `hold` (waits N seconds).

| Folder | Engine |
|---|---|
| [claude/](claude/) | Claude Code through the Agent SDK |
| [codex/](codex/) | Codex app-server |
| [opencode/](opencode/) | OpenCode over ACP |

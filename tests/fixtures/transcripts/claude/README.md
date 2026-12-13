# Claude Code transcripts

- Claude Code 2.1.328 (the user's installed binary), driven by `@anthropic-ai/claude-agent-sdk` 0.3.330 under Bun 1.3.14.
- Model `haiku` (resolves to `claude-haiku-5-5`). `permissionMode: "default"`, `settingSources: []`.
- Recorded on 2026-11-23 with `spikes/q1-claude.ts turns`. All five files come from one session in one process.
- `in` lines are `SDKMessage` objects from `query()`, plus `{ canUseTool: ... }` for each callback call.
  `out` lines are the user messages sent through streaming input, plus `{ canUseToolResult: ... }`.

| File | What happens |
|---|---|
| `plain-reply.jsonl` | "Reply with exactly: hello from kivobot". Includes `system/init` and `stream_event` deltas |
| `tool-approval.jsonl` | Bash `date > approval-probe.txt`. `canUseTool` fires for `Bash` with `suggestions`; the script allows it |
| `question.jsonl` | `AskUserQuestion` arrives through `canUseTool`. The answer goes back as `updatedInput.answers` keyed by question text |
| `mcp-hold.jsonl` | `mcp__kivobot__hold` with 300 seconds over HTTP MCP with a bearer header. The tool is first loaded through `ToolSearch` |
| `interrupt.jsonl` | `interrupt()` after the first text delta. A `user` message "[Request interrupted by user]" follows, then a `result` with `subtype: "error_during_execution"`, `is_error: true`, `terminal_reason: "aborted_streaming"` |

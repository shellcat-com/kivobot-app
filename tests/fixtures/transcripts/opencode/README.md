# OpenCode transcripts

- OpenCode 1.19.5 (the user's installed binary), `opencode acp --cwd <folder>` over stdio, ACP v1 (`protocolVersion: 1`), JSON-RPC 2.0 one message per line.
- Model `opencode/deepseek-v4.1-flash-free`, set through `OPENCODE_CONFIG_CONTENT` with `permission.bash: "ask"`, `"kivobot_*": "allow"`, and `mcp.kivobot` (`type: "remote"`, bearer header, `timeout: 330000`). `session/new` also passed a second server, `kivobot_acp`, as an ACP `http` entry.
- Recorded on 2026-11-23 with `spikes/q3-opencode.ts turns`. One session. The last two files come from a second process.
- `in` lines are what the agent wrote. `out` lines are what the script wrote.

| File | What happens |
|---|---|
| `plain-reply.jsonl` | "Reply with exactly: hello from kivobot". `session/prompt` returns `stopReason: "end_turn"` with `usage` |
| `tool-approval-and-mcp-hold.jsonl` | `bash` `date > approval-probe.txt` raises `session/request_permission`, answered `{outcome: {outcome: "selected", optionId: "once"}}`. Then `kivobot_hold` with 300 s runs without a permission request and returns `held 300 seconds` |
| `session-load.jsonl` | `initialize` in a new process, then `session/load`: 9 `session/update` lines replay the history before the response |
| `cancel.jsonl` | `session/cancel` after the first `agent_message_chunk`; the prompt returns `stopReason: "cancelled"` |

No question transcript: OpenCode's `question` tool did not come up in these turns.

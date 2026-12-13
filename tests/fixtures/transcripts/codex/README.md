# Codex transcripts

- codex-cli 0.170.0 (the user's installed binary), `codex app-server` over stdio, newline-delimited JSON-RPC without the `jsonrpc` field.
- Model `gpt-6-luna`, `effort: "low"` on every `turn/start`. Thread started with `approvalPolicy: "untrusted"`, `sandbox: "read-only"`, `developerInstructions`, and a `config.mcp_servers.kivobot` override (`url`, `http_headers.Authorization`, `tool_timeout_sec: 330`, `startup_timeout_sec: 20`).
- Recorded on 2026-11-23 with `spikes/q2-codex.ts turns`. One thread. The third file comes from a second app-server process after `thread/resume`.
- `in` lines are what app-server wrote (responses, notifications, server requests). `out` lines are what the script wrote.

| File | What happens |
|---|---|
| `plain-reply.jsonl` | "What is the code word?" The answer `kivo-7731` comes from `developerInstructions` |
| `tool-approval.jsonl` | `item/commandExecution/requestApproval` for `date > approval-probe.txt`, answered `{ "decision": "accept" }`, then `serverRequest/resolved` |
| `mcp-hold-interrupt.jsonl` | After `thread/resume` in a new process: `mcpToolCall` to `kivobot.hold` for 300 seconds. Codex first sends `mcpServer/elicitation/request` with `_meta.codex_approval_kind: "mcp_tool_call"`, answered `{ "action": "accept", "content": {} }`. The call completes after 300 s. Then `turn/interrupt`, and `turn/completed` with `status: "interrupted"` |

No question transcript: `item/tool/requestUserInput` is marked experimental, and the 3-turn budget for Codex was spent on the cases above.

# ADR 0004: Three adapters: Claude Agent SDK, Codex app-server, ACP

Status: accepted, 2026-11-23

## Decision

- Three adapters sit behind one interface, `EngineAdapter` in `packages/engine-kit`.
- `claude` uses the Claude Agent SDK pointed at the user's binary. `codex` uses `codex app-server`, JSON-RPC over stdio. `acp` uses the ACP client library, with OpenCode as the first preset.
- Every adapter reports a capability object. Core and the UI never branch on an engine's name.

## Reason

- These are the documented programmatic interfaces. Each one gives approvals, interrupt, and a model list.
- One ACP adapter covers OpenCode and about fifteen other agents.

## Rejected

- Reading the terminal output of the command-line programs.
- A separate adapter for each ACP agent.
- OpenCode's HTTP API as the main path. It differs between OpenCode 1 and 2. It stays as the fallback if ACP fails the spike.

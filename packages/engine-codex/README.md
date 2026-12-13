# @kivobot/engine-codex

Bots on the user's installed Codex, through `codex app-server` (master plan 4.4).

| File                             | What it holds                                                                      |
| -------------------------------- | ---------------------------------------------------------------------------------- |
| `src/adapter.ts`                 | `codexAdapter`: probe, model list, sign-in command, sessions                       |
| `src/session.ts`                 | One bot session: one `codex app-server` child in its own process group, one thread |
| `src/map.ts`                     | Every Codex message mapped to `EngineEvent`, and the answers sent back             |
| `src/thread-config.ts`           | The `thread/start` settings: mode, instructions, and the `config` override         |
| `src/rpc.ts`                     | Newline-delimited JSON-RPC over stdio, with a time limit per request               |
| `src/generated/`                 | Codex's own protocol types. Do not edit by hand                                    |
| `src/testing/fake-app-server.ts` | A stand-in app-server for the session tests                                        |
| `live/smoke.ts`                  | The opt-in live test                                                               |

## What a bot thread sees

The `config` override at `thread/start` and `thread/resume`:

- adds `mcp_servers.kivobot` with the session's URL, `http_headers.Authorization`,
  `tool_timeout_sec = 330`, and `default_tools_approval_mode = "approve"`. Without that,
  approval policy `never` (Read only) fails every KivoBot call with "MCP tool call requires
  approval, but approval policy is never", and `on-request` asks first. It covers only the
  `kivobot` server's tools;
- sets `enabled = false` on every MCP server of the user's own Codex config, from the first
  thread request. The names come from `mcpServerStatus/list` in a separate short-lived
  app-server (`src/discover.ts`), never in the bot's own, because listing makes Codex connect
  to those servers. KivoBot never reads `~/.codex`. The names are cached for 10 minutes per
  codex binary;
- turns off `features.apps` (the ChatGPT apps server) and `features.plugins`;
- sets `project_doc_max_bytes = 0` when the bot does not load project instructions.

After the thread starts, the session lists that thread's servers (this starts none of them).
It fails closed when any server other than `kivobot` is not `disabled`, or Codex refuses to
turn one off. If the names came from the cache, the session lists them again in a fresh
discovery app-server and tries once more. Otherwise it does not open, and the error names no
server.

If Codex still asks before a KivoBot tool call (`mcpServer/elicitation/request` with
`codex_approval_kind: "mcp_tool_call"`), the adapter answers yes for the `kivobot` server
without a card, and no for anything else.

## Generated types

```sh
bun run scripts/gen-codex-types.ts
```

It runs `codex app-server generate-ts` (about 789 files), keeps the files the adapter imports
and what they import (205 files for codex-cli 0.170.0), and records the version in
`src/generated/CODEX_VERSION.txt` and `src/generated/version.ts`. Add a root to `ROOTS` in the
script when the adapter needs a new type.

## Live test

```sh
KIVO_LIVE=1 bun run live:codex            # 3 short turns
KIVO_LIVE=1 bun run live:codex --static   # no model request
KIVO_LIVE=1 bun run live:codex --read-only-tool   # 1 turn: a KivoBot tool in Read only
```

Evidence goes to `.artifacts/t05/`. The script stops when `live-turns.jsonl` there holds 4 turns.

```sh
KIVO_LIVE=1 bun run packages/engine-codex/live/approval-gate.ts
```

Checks, with no model request, that a KivoBot tool runs without a card in Read only, Ask
first, and Auto edit. The thread uses the adapter's settings and a fake model provider on
127.0.0.1:47151 that calls the tool. `--without-approve` is the control and must fail.

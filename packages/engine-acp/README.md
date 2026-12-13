# @kivobot/engine-acp

Bots on any ACP agent. OpenCode is the first preset and the only tested one.

## Use it

```ts
import { createAcpAdapters } from "@kivobot/engine-acp";
import { bridgeCommand } from "@kivobot/engine-acp/bridge";

const acp = createAcpAdapters(); // { opencode, cursor, grok }
const adapter = acp[connection.preset]; // SessionContext has no preset, so pick by connection
```

Each adapter has `kind: "acp"` and a `preset`. `probe(target)` uses `target.preset`.

## How a session runs

1. Start the preset's command in its own process group: `opencode acp --pure --cwd <bot folder> --port <free port> --hostname 127.0.0.1`. `--pure` keeps the user's global plugins out (master plan 4.4, rule 3).
2. ACP `initialize` with protocol version 1. KivoBot advertises no file and no terminal capabilities. An agent on another version is refused.
3. `session/load` when there is a resume id and the agent offers it, else `session/new`. A session the agent no longer has starts fresh.
4. On "authentication required" (`-32000`), call `authenticate` once, only with the preset's `authMethodId`. OpenCode's `opencode-login` does nothing but return. Cursor and Grok Build have none, so they report `needs_sign_in`. KivoBot never starts a sign-in.
5. Set `model` and `effort` through the session's config options when the agent offers them.
6. Each turn sends one `session/prompt`. `session/cancel` stops it. `session/request_permission` becomes a card or an answer (below).

## OpenCode

`OPENCODE_CONFIG_CONTENT` holds, for each session:

- `model`, when the bot names one.
- `permission`: the OpenCode column of `engine-kit/src/modes.ts`, plus `"kivobot_*": "allow"` so KivoBot's tools raise no card. Full auto sets `"*"` and every OpenCode permission key to `allow`.
- `mcp.kivobot`: `type: "remote"`, the URL, the bearer header, `timeout: 330000`.
- `mcp.<name>: { enabled: false }` for each of the user's MCP servers seen before.
- `agent.build.prompt`: the bot prompt.

The child environment also gets:

- `OPENCODE_DISABLE_AUTOUPDATE=1`, so a bot start never updates the user's OpenCode.
- `OPENCODE_DISABLE_CLAUDE_CODE_SKILLS=1` and `OPENCODE_DISABLE_EXTERNAL_SKILLS=1`, so the user's Claude Code skills and other external skills do not load.
- When "load project instructions" is off: `OPENCODE_DISABLE_PROJECT_CONFIG=1` (no project `opencode.json`, `.opencode` folders, AGENTS.md, CLAUDE.md, or CONTEXT.md) and `OPENCODE_DISABLE_CLAUDE_CODE_PROMPT=1` (no CLAUDE.md, including `~/.claude/CLAUDE.md`). When it is on, OpenCode's default applies.

`OPENCODE_PERMISSION` and `OPENCODE_SERVER_USERNAME` are removed from the child environment. OpenCode merges `OPENCODE_PERMISSION` after the config content, so it would replace the mode.

**Accepted gap:** OpenCode 1.19.5 always reads the user's global instructions in `~/.config/opencode/AGENTS.md`. No variable or flag turns that off, so an OpenCode bot sees that file. The lead accepted this and records it in the plan.

### Only KivoBot's MCP server

OpenCode merges the user's global config into every ACP session, MCP servers included. A test with a throwaway `XDG_CONFIG_HOME` showed a global server start inside a bot session. On this Mac the user's real config adds none today.

So the names come first, from a separate process (`src/opencode/discover.ts`):

1. Before the first bot session, the adapter starts a short-lived `opencode acp --pure` in an empty temp folder, with no KivoBot server, no bot, and no session. After `initialize`, `GET /mcp` on OpenCode's local server lists every server the user's config adds. Then the process group is killed and the folder removed. No model request is made.
2. The names are kept in memory for 10 minutes, per binary and config location (`HOME`, `XDG_CONFIG_HOME`, `OPENCODE_CONFIG`, `OPENCODE_CONFIG_DIR`), as the Codex adapter does. Sessions that ask at the same time share one discovery run.
3. Every bot session sets `mcp.<name>.enabled = false` for each name, from the first try.
4. If discovery fails, no bot session starts (`foreign_mcp`).

OpenCode connects to each server to report its state, so a user's server starts once in the discovery folder, at most once in 10 minutes. It never starts inside a bot session. Only names and states are read. The user's config files are never opened.

Each session is still checked. `opencode acp` runs OpenCode's local server on a port KivoBot picks, with a random `OPENCODE_SERVER_PASSWORD`. After the session opens, and before each turn, `GET /mcp` lists the session's MCP servers. Any server other than `kivobot` that is not `disabled` is foreign:

- At open: a server discovery did not see (added since, or from the project's config when project instructions are on) closes the session. The name is added to the cache, and one more session opens with it turned off. If a foreign server is still on, opening fails with `foreign_mcp`.
- Before a turn: the turn fails with `foreign_mcp` and the session closes.
- If the check cannot run, the session fails. It fails closed.

### Models

`listModels` runs `opencode models` each time and keeps the `provider/model` lines. `--verbose` is not used, because it prints each provider's options and headers. Tags:

| Model                                    | Tags                   |
| ---------------------------------------- | ---------------------- |
| `opencode/*-free`, `opencode/big-pickle` | `free`, `experimental` |
| `ollama/*`, `lmstudio/*`                 | `local`                |
| anything else                            | none                   |

The default is `opencode/deepseek-v4.1-flash-free` when it is listed, else the first free model.

### Probe

Binary, `--version`, then `opencode models`. A list with models means `connected`. No model request is made. Billing is `free` when every model is free or local, `local` when every model is local, else `unknown`.

## Permission requests

- OpenCode applies the mode itself. A request it still sends becomes a card.
- Cursor and Grok Build follow the `acp` column of `modes.ts`. Read only rejects edit and execute kinds. Auto edit allows edit kinds when every path is inside the bot's folder, with symbolic links followed. Full auto allows everything. The rest is a card.

For Auto edit, "every path" means every path the request names: ACP `locations`, and every path-like field of the raw input at any depth (`path`, `filePath`, `destination`, `source`, `newPath`, `oldPath`, `target`, `to`, and the like), from the request and the tool call's earlier updates. A card is raised when any path is outside the folder, or when a path-like field cannot be read as a local path: a `~` path, an empty value, a URL other than `file:`, or a patch whose text names the files.

KivoBot's tools (`kivobot_*` on OpenCode) are allowed at once. A tool of a known foreign server is refused. "Always allow" goes back as the agent's own always option, which OpenCode keeps in memory for that process only. KivoBot's broker keeps the lasting rule.

## Bot prompt

OpenCode gets it as `agent.build.prompt`. A preset without a config hook gets it as a `<kivobot-instructions>` block in the first prompt of each session.

## Stdio bridge

For an agent without HTTP MCP: `@kivobot/engine-acp/bridge`. `bridgeCommand()` returns `[bun, .../bridge/main.ts]`. The adapter passes `KIVOBOT_MCP_URL` and `KIVOBOT_MCP_TOKEN` in the server's `env` in `session/new`. The bridge posts each line to `/mcp` with the bearer, keeps the MCP session id, reads JSON and SSE answers, and answers requests in any order.

Limits, each ending as a JSON-RPC error for that request:

- 330 seconds per request: one tool call's 5-minute limit plus a margin. A stalled daemon cannot hang a request or the bridge's shutdown.
- 8 requests in flight. The rest wait their turn.
- 8 MB per SSE frame or JSON answer.

## Presets

| Preset     | Command            | Sign in               | Tested                       |
| ---------- | ------------------ | --------------------- | ---------------------------- |
| `opencode` | `opencode acp`     | `opencode auth login` | Yes, OpenCode 1.19.5         |
| `cursor`   | `agent acp`        | `agent login`         | No. Built from Cursor's docs |
| `grok`     | `grok agent stdio` | `grok login`          | No. Built from xAI's docs    |

## Tests

- `bun test packages/engine-acp`: replay of the four OpenCode transcripts, the permission block of each mode, the policy, models, probe, the bridge, and sessions against a scripted fake agent (`src/testing/fake-agent.ts`): auth, allow, deny, cancel, exit mid-prompt, resume, the MCP check.
- `KIVO_LIVE=1 bun run live:acp`: live smoke on free models, at most 12 turns.
- `KIVO_LIVE=1 bun run packages/engine-acp/live/mcp-isolation.ts`: the real OpenCode with a throwaway global config. No model turns.
- `KIVO_LIVE=1 bun run packages/engine-acp/live/pure-check.ts`: the real OpenCode under `--pure`, with the adapter's argv and env. Checks the KivoBot server, the permission block, the model, and the agent prompt. No model turns.

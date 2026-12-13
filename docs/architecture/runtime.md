# Runtime: from `chat.send` to the stored item

Written by task T01. It describes the walking skeleton: one daemon, one WebSocket, the mock engine, and a plain web app. Later tasks extend each part in place.

## One turn

1. The web app calls `chat.send` with the bot id, the text, and a `clientId` it made. A resend with the same `clientId` returns the first message and makes no new run.
2. `rpc/chat.ts` calls `Orchestrator.send` in `packages/core/src/runs`. In one transaction it stores the `user_message` item and a `queued` run, and appends `item.added`, `run.updated`, and `bot.updated` to the event log. Nothing has touched an engine yet.
3. After the transaction commits, the event hub sends each stored event to every subscribed socket as an `evt` frame with its `seq`.
4. `pump()` starts the oldest queued run of each bot that has no active run, while the number of `starting` and `running` runs is under `maxConcurrentRuns` and Pause all is off. A run that waits on a card holds no slot, so entering `waiting_approval` or `waiting_user` calls `pump()` too.
5. The run moves to `starting`. The orchestrator opens the bot's engine session, or reuses it. A session is tied to one connection and one workspace. A change to either, or to the model, effort, or mode, opens a new engine session. The engine's own session id is stored, so the next session resumes it.
6. The run moves to `running`. The orchestrator reads `runTurn()` and turns each `EngineEvent` into items and events:

   | Engine event | What happens |
   |---|---|
   | `text_delta`, `reasoning_delta` | The first one adds a `bot_message` or `reasoning` item with empty text. Each delta goes out live as `item.delta` |
   | `text_done`, `reasoning_done` | The item gets the final text and `streaming: false`, then `item.updated`. A bot message also sets the roster preview and adds one unread |
   | `tool_start`, `tool_output`, `tool_end` | A `tool_call` item. Output goes out live as `tool.output`. The bot's live state is Working with the tool's title |
   | `plan` | One `plan` item per run, updated in place |
   | `approval_request`, `question_request` | A card record, its item, the run in `waiting_approval` or `waiting_user`, and the bot under Needs you |
   | `rate_limit` | A `rate_limited` note |
   | `turn_end` | The run ends as `completed`, `failed`, or `cancelled` |

7. When the run ends, open blocks stop streaming, running tools are marked failed, open cards are cancelled, a note is added for a stop or a failure, and the next queued run starts.

An answer to a card is stored first, then passed to the engine. If the engine refuses it, the run fails with the reason, the engine session is closed (the next run resumes it), and `approvals.respond` or `questions.answer` returns `engine_unavailable`. KivoBot never shows a run as running while the engine still waits for an answer.

A message sent while the bot works is stored with `queued: true`. When its run starts, `queued` turns false and its `createdAt` becomes the start time, so it sorts after the reply it waited for. Items of one bot never get an earlier `createdAt` than the bot's newest item. The chat is ordered by `createdAt`, then by id.

## Streaming, reloads, and reconnects

- Deltas are live events and are not stored. The text so far is saved to the item about once a second, without an event.
- On `app.subscribe` and on `chat.history`, the orchestrator saves the exact text of every streaming item and sends it as `item.updated`. The socket is ordered, so the page holds that text and every later delta continues from it. Nothing is lost or doubled.
- A new page: `app.snapshot`, then `app.subscribe` from the snapshot's `lastSeq`, then `chat.history` for the open bot.
- A reconnect: `app.subscribe` from the last `seq` the page applied. More than 5,000 missing events, a trimmed log, or a `seq` the log never had answers `resync_required`, and the page starts over with a snapshot.
- The page applies each stored event once, in `seq` order.

## Restart

One daemon owns a data folder. Before it opens the database it creates `kivobotd.lock` in the data folder with its pid and the start time `ps` reports for it. A second daemon on the same folder refuses to start and names the first one's pid. A lock whose process is gone, or whose pid now names another process, is taken over. A database whose schema version is newer than this build's migrations is refused with a message, and is left as it was.

`Runtime.start()` runs recovery before the socket opens: runs that were `starting`, `running`, or waiting become `interrupted` with a `run_interrupted` note and are never run again. Open cards are cancelled. Streaming items stop streaming. Bot states go back to idle. Then queued runs start. Shutdown leaves run state alone, so a clean stop and a crash recover the same way.

## Local access

`kivobotd` listens on `127.0.0.1` only. At start it prints a launch address with a one-time key after `#k=`. The page trades the key at `POST /auth/exchange` for an HttpOnly, SameSite=Strict cookie that lasts 30 days, and removes the key from the address bar. Every request needs a Host of `127.0.0.1:<port>` or `localhost:<port>`. The `/ws` upgrade also needs the cookie and an Origin equal to the daemon's own, or one listed in `KIVOBOT_DEV_ORIGINS` when `KIVOBOT_DEV=1`. The `meta` table keeps the SHA-256 hash of each session cookie with its expiry under `web_sessions`, never the cookie itself, so an open tab keeps working after a daemon restart. Expired hashes are dropped when a cookie is checked.

## Where things live

| Part | Place |
|---|---|
| Interfaces core is given: the store, the clock, the adapter registry, session support, the logger | `packages/core/src/ports` |
| The event hub: stores events in the change's transaction, sends them after commit, replays | `packages/core/src/events` |
| The orchestrator: queue, cap, sessions, event mapping, cards, stop, recovery | `packages/core/src/runs` |
| Bots: create, update, connection change, reset, delete, read state | `packages/core/src/bots` |
| Settings with defaults, chat history | `packages/core/src/settings`, `packages/core/src/chat` |
| Core wired together | `packages/core/src/runtime` |
| Fakes for tests: in-memory store, fake clock, a runtime on the mock engine | `packages/core/src/testing`, `packages/core/src/clock` |
| SQLite schema, migrations, one repository per table | `packages/store/src` |
| The mock engine and Mock A, B, and C | `packages/engine-kit/src/mock` |
| HTTP routes, the socket, auth, static files | `apps/daemon/src/server.ts`, `apps/daemon/src/http`, `apps/daemon/src/ws` |
| RPC handlers | `apps/daemon/src/rpc/<file>.ts` |
| The adapter registry | `apps/daemon/src/engines.ts` (the lead's file) |

`packages/core` imports nothing from `bun:*`, the store, or an engine package. A test in `packages/core/src/boundaries.test.ts` checks it.

## Adding to the runtime

- **A mock scenario.** Write `packages/engine-kit/src/mock/scenarios/<name>.ts` and add it to the list in `scenarios/index.ts`. A message with `/mock <name> words` plays it with `ctx.args` set to the words. `ctx.mcp.callTool` calls a KivoBot tool over MCP with the session's token.
- **An RPC method.** Each method has exactly one handler, in the file of the task that owns it. The stub that says `not_implemented` is already in that file: replace it. The daemon refuses to start if a method has no handler or two.

  | File | Methods | Owner |
  |---|---|---|
  | `app.ts`, `bots.ts`, `chat.ts`, `approvals.ts`, `questions.ts`, `rules.ts`, `runs.ts` | `app.*`, `bots.*` except below, `chat.*` except below, cards, `rules.*`, `runs.*` | T07 |
  | `connections.ts`, `terminal.ts` | `connections.*`, `terminal.*` | T10 |
  | `memory.ts`, `team.ts` | `memory.*`, `team.log` | T11 |
  | `routines.ts` | `routines.*` | T12 |
  | `templates.ts` | `templates.list`, `bots.createFromTemplate` | T17 |
  | `apps.ts` | `apps.*` | T19 |
  | `handoff.ts`, `shares.ts`, `attention.ts` | `chat.handOff`, `chat.export`, `shares.*`, `bots.snooze`, `bots.wake`, `bots.setPaused` | T23 |
  | `helpers.ts` | `helpers.review` | T25 |
  | `diagnostics.ts` | `diagnostics.export` | Not assigned yet |

- **The `/mcp` route.** `apps/daemon/src/http/mcp.ts` is a stand-in that checks the bearer token and answers 501. T11 replaces it. Tokens come from `apps/daemon/src/tokens.ts`.

## The web app

- `src/client`: the socket with reconnect and `sinceSeq`, the launch-key exchange, and `call()` for RPC. When syncing on a new connection fails, `sync.ts` calls `KivoSocket.reconnect()`, which drops that connection and lets the usual backoff open a new one. Only `close()` stops the socket for good.
- `src/state`: one Zustand store. `apply.ts` holds the pure functions that apply snapshots, history pages, stored events, and live events.
- `src/hooks`: `useBots`, `useChat`, `useRun`, `useApprovals`, `useConnections`, `useRoutines`, `useMemory`, `useSettings`, `useConnectionStatus`. Views read state only through these. `useChat` leaves out a helper's items, except its cards. After a failed `chat.history` it does not load again by itself; `retry()` or a full resync does. A message box keeps the draft's client id (`clientIdFor`) until `chat.send` is acknowledged, so a retry after a timeout cannot make two messages.
- `src/copy/<feature>.ts`: one copy file per feature. `copy/en.ts` collects every file in the folder with Vite's `import.meta.glob`, and with Bun under `bun test`. A file exports its strings as default and adds its key to `CopyBook` (see the comment at the top of `en.ts`). Read copy with `t("chat.send")` or `copy.chat.send`.

### Where a later UI task mounts its feature

- `src/main.tsx` renders `src/App.tsx`, which sets the colour scheme, shows notices, and renders `AppShell` from `features/shell`.
- T09 replaces `features/shell` and `features/bots` and owns the route layout under `App`. Its shell renders `ChatView` from `features/chat` in the chat column.
- T08 replaces `features/chat`. `ChatView` is the entry point the shell uses.
- Every other folder from master plan 8.2 exists with a placeholder that renders nothing: `connections`, `onboarding`, `settings` (T09), `panels` (T13), `appearance` (T16), `templates` (T17), `board` (T18), `apps` (T22), `menus` and `handoff` (T24), `helpers` (T26). Each task fills its folder and mounts through the slots and registries T08 and T09 build.
- `src/styles/tokens.css` is a stand-in with the starting values of master plan 8.3. When T03 merges, `src/styles/app.css` imports the design system's `tokens.css` instead.
- `index.html` has a marked place for T16's before-first-paint block.

## Running it

- `bun run dev` starts the daemon and Vite on this worktree's ports (47100 + 10N for a `task/tNN-...` branch, Vite one above), with `KIVOBOT_DEV=1`, data in `.kivobot-dev/`, and bot workspaces in `.kivobot-dev/workspaces/`. Vite passes `/auth`, `/ws`, `/healthz`, and `/mcp` to the daemon. `--no-open` skips the browser and prints the address.
- `bun run start` runs the daemon alone. It serves `apps/web/dist` after `bun run build`.
- `KIVOBOT_MOCK_DELAY_SCALE` speeds the mock engine up in dev (0 runs without waiting).
- Browser checks use the Chromium build already cached on this Mac (`chromium_headless_shell-1248`) through `executablePath`. Nothing is downloaded.

## Not in this version

These are later tasks' work: permission rules and Always allow (Always allow is passed to the engine, but no rule is saved), Full auto (refused for now), the cap's memory-pressure hold, the watchdog, the crash retry, idle session shutdown, keep-awake, card expiry, the prompt builder, and the real MCP server.

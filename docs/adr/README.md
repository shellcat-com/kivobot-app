# Architecture decision records

One file for each decision in master plan section 17. Each says what was decided, why, and what was rejected.

The lead approves every new ADR. A task agent that needs to depart from the plan writes the reason in its handoff and waits for the lead.

| ADR | Decision |
|---|---|
| [0001](0001-one-local-daemon-and-web-ui.md) | One local daemon and a web UI |
| [0002](0002-typescript-on-bun.md) | TypeScript on Bun for the server |
| [0003](0003-drive-official-engines.md) | Drive official engines, no agent loop of our own |
| [0004](0004-three-adapters.md) | Three adapters: Claude Agent SDK, Codex app-server, ACP |
| [0005](0005-credentials-boundary.md) | The credentials boundary |
| [0006](0006-bots-reach-kivobot-through-mcp.md) | Bots reach KivoBot through an MCP server |
| [0007](0007-one-websocket-stored-events.md) | One WebSocket with stored, ordered events and live deltas |
| [0008](0008-four-permission-modes-one-broker.md) | Four permission modes behind one approval broker |
| [0009](0009-one-chat-per-bot.md) | One continuous chat per bot, with sessions underneath |
| [0010](0010-memory-is-plain-files.md) | Memory is plain files that go into the prompt |
| [0011](0011-one-scheduler-skip-missed-never-rerun.md) | One scheduler, missed routines skip, interrupted runs are never re-run |
| [0012](0012-react-token-design-system.md) | React with a token-based design system |
| [0013](0013-engine-process-per-session.md) | An engine process per bot session, stopped when idle |
| [0014](0014-local-git-local-review.md) | Local git only, and a local review gate |
| [0015](0015-settings-providers-appearance-follow-t3-code.md) | Settings, Providers, and Appearance follow T3 Code's screens |
| [0016](0016-templates-are-data-board-only-reads.md) | Bot templates are bundled data, and the team board only reads |
| [0017](0017-platform-order.md) | Order of platforms |
| [0018](0018-apps-gateway.md) | Apps go through a gateway in the daemon |
| [0019](0019-handoff-mention-snooze-pause.md) | Hand-off and mentions through share grants, snooze apart from pause |
| [0020](0020-design-md-paper-folds-one-interface.md) | DESIGN.md is the visual source of truth |
| [0021](0021-helpers.md) | Helpers: temporary agents on other models inside one job |
| [0022](0022-tool-wait-limit.md) | A KivoBot tool never holds a call longer than 4 minutes |
| [0023](0023-interactive-pages-in-a-locked-frame.md) | Interactive pages run in a locked frame on a separate local origin |
| [0024](0024-updates-only-on-click.md) | KivoBot updates an agent program only when the user clicks Update |
| [0025](0025-web-search-through-kivobot.md) | Web search through KivoBot, with Tavily and a Wikipedia fallback |

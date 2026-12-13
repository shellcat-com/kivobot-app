---
name: code-structure
description: KivoBot's package boundaries and where code goes. Use when you add a file, an import, or a dependency, or when you are unsure which package owns a piece of logic.
---

# Code structure

KivoBot has two layers. `packages/core` says what a flow means. Every other package says how one operation is done.

## The two layers

| Layer | Holds | Examples |
|---|---|---|
| Meaning: `packages/core` | The rules of a flow | A run's states, the queue, the cap, when an approval is needed, what a routine does after a missed time |
| Mechanics: every other package | One operation against one outside thing | Starting an engine process, reading and writing SQLite, serving the WebSocket, handling one MCP tool call |

`packages/core` imports no engine package, no store implementation, and nothing from `bun:*`. It receives the store, the clock, the adapter registry, and every other outside thing as an injected interface. Its tests run with fakes and a fake clock (`packages/core/src/boundaries.test.ts` enforces this).

Two quick tests:
- A rule sits in a mechanics package. Move it to `packages/core`.
- `packages/core` reaches for a file, a socket, or a process. Give it an interface instead.

## Shared packages and platform branches

- `packages/contracts`: every entity, RPC method, event, and error as a Zod schema. Read `packages/contracts/README.md` before editing.
- `packages/engine-kit/src/platform`: all OS-specific branches for macOS, Linux, and Windows in the daemon and scripts.
- `apps/desktop/src-tauri/launcher/src/platform.rs`: OS-specific desktop launcher branches.
- Client transport, state, and hooks (`apps/web/src/client`, `state`, `hooks`, or `packages/client` once extracted) stay free of DOM-only APIs so web and React Native can share them.

## Engines

- Core and the UI read an adapter's capability object. They never branch on an engine's name.
- Each adapter maps native output to `EngineEvent` in one file, covered by replay tests.
- Each adapter reads its column of the mode table from `packages/engine-kit/src/modes.ts`.
- Use the user's installed binary. Never bundle, patch, or redistribute an engine.

## The web app

- One folder per feature under `apps/web/src/features/`.
- View components read state through hooks (`useBots`, `useChat`, `useRun`, etc.). They hold no protocol logic.
- UI copy goes in one file per feature: `apps/web/src/copy/<feature>.ts`. `en.ts` collects them automatically.
- Colours, sizes, fonts, and motion come from design tokens (`DESIGN.md`). Avoid hard-coded values in components.

## Files and dependencies

- Name a file after the one thing it holds.
- Split a file by concern, not by line count.
- Put unit tests next to the code as `name.test.ts`, and Playwright tests in `tests/e2e/<name>.e2e.ts`.
- Import subfolders by subpath (`@kivobot/core/runs` -> `packages/core/src/runs/index.ts`). Give each subfolder an `index.ts`.
- Fix lockfile conflicts by running `bun install`, never by hand.

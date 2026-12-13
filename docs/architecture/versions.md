# Versions

Recorded on 2026-11-23, at the start of the build (task T00). `bun.lock` pins the exact versions. This page is the readable copy.

## Tools on the build Mac

| Tool | Version |
|---|---|
| macOS | 27.0.1 |
| Bun | 1.3.14 |
| Node.js | 25.8.1 |
| Git | 2.53.0 |
| Claude Code | 2.1.328 |
| Codex CLI | 0.170.0 |
| OpenCode | 1.19.5 |

The three engine versions are the tested versions named in master plan 4.11. No Rust toolchain is installed, and none is needed before milestone 3.

## Dependencies

"Dev" marks a development dependency.

| Package | Version | Used by |
|---|---|---|
| `typescript` | 7.0.2 | Workspace root, dev |
| `@biomejs/biome` | 2.6.8 | Workspace root, dev |
| `@types/bun` | 1.4.5 | Workspace root, dev |
| `@playwright/test` | 1.65.1 | Workspace root, dev. Browser tests in `tests/e2e` |
| `zod` | 4.6.7 | `packages/contracts`, `packages/bot-tools` |
| `drizzle-orm` | 0.45.4 | `packages/store` |
| `drizzle-kit` | 0.31.11 | `packages/store`, dev |
| `croner` | 11.0.1 | `packages/core` |
| `cronstrue` | 3.43.0 | `packages/core` |
| `ulid` | 3.0.2 | `packages/core` |
| `@anthropic-ai/claude-agent-sdk` | 0.3.330 | `packages/engine-claude` |
| `@agentclientprotocol/sdk` | 2.9.1 | `packages/engine-acp` |
| `@modelcontextprotocol/sdk` | 1.32.2 | `packages/bot-tools`, `packages/app-gateway` |
| `hono` | 4.13.20 | `apps/daemon` |
| `react` | 19.3.1 | `apps/web`, `packages/ui` |
| `react-dom` | 19.3.1 | `apps/web`, `packages/ui` |
| `radix-ui` | 1.8.1 | `packages/ui` |
| `motion` | 14.14.0 | `apps/web`, `packages/ui` |
| `lucide-react` | 1.78.0 | `apps/web`, `packages/ui` |
| `tailwindcss` | 4.3.5 | `apps/web`, `packages/ui`, dev |
| `@tailwindcss/vite` | 4.3.5 | `apps/web`, `packages/ui`, dev |
| `vite` | 8.3.8 | `apps/web`, `packages/ui`, dev |
| `@vitejs/plugin-react` | 6.3.0 | `apps/web`, `packages/ui`, dev |
| `@types/react` | 19.3.0 | `apps/web`, `packages/ui`, dev |
| `@types/react-dom` | 19.3.0 | `apps/web`, `packages/ui`, dev |
| `zustand` | 5.1.0 | `apps/web` |
| `@tanstack/react-virtual` | 3.14.28 | `apps/web` |
| `cmdk` | 1.1.1 | `apps/web` |
| `streamdown` | 2.8.0 | `apps/web` |
| `react-markdown` | 10.1.0 | `apps/web` |
| `shiki` | 4.6.0 | `apps/web` |
| `@xterm/xterm` | 6.0.0 | `apps/web` |
| `@xterm/addon-fit` | 0.11.0 | `apps/web` |

## Notes

- `bun pm untrusted` reported no dependency with an install script that is waiting for trust.
- `@agentclientprotocol/sdk` is at package version 2.9.1. The plan targets ACP protocol version 1 (master plan section 13). A package version is not a protocol version, so task T06 checks which protocol this package speaks.
- A task that adds a dependency names it in its handoff. The lead adds it to this page at the merge.

## How to read these again

```sh
bun --version
node --version
git --version
claude --version
codex --version
opencode --version
sw_vers -productVersion
bun pm ls --all
```

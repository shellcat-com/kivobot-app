# ADR 0002: TypeScript on Bun for the server

Status: accepted, 2026-11-23

## Decision

- The daemon and every package are TypeScript on Bun. The UI is React.
- Rust is used only for the Tauri shell in milestone 3.

## Reason

- This Mac has Bun and Node installed and no Rust toolchain.
- The official interfaces are TypeScript: the Claude Agent SDK, the ACP client library, and the MCP SDK.
- Bun runs TypeScript directly, has SQLite, WebSocket, and a pseudo-terminal built in, and installs fast in every worktree.
- Response time in this app is model latency and process start, not server language.

## Rejected

- Rust with Tauri, Axum, sqlx, and twelve crates. Each worktree would need its own multi-gigabyte build folder and a slow compile, and we would write the SDKs by hand.
- Electron. It is large and uses more memory, with no benefit before milestone 3.
- Node with native add-ons. Installs are slower in every worktree.
- Effect. It is hard for parallel agents to write consistently.

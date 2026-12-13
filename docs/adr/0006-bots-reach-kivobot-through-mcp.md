# ADR 0006: Bots reach KivoBot through an MCP server

Status: accepted, 2026-11-23

## Decision

- The daemon serves an MCP server named `kivobot` at `/mcp` and adds it to every engine session.
- Each session gets its own bearer token, made at session start and revoked at session end.
- The token names the bot and the session and has a scope, `bot` or `helper`.

## Reason

- Every engine can load an MCP server, so one set of typed tools works for all three adapters.
- The app can gate each tool and show each call.
- A token for each session ties a call to one bot and one run.

## Rejected

- A shell command that bots call. It is untyped, hard to gate, and hard to show.
- A different integration for each engine.
- One shared token for all bots.

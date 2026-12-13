# ADR 0018: Apps go through a gateway in the daemon

Status: accepted, 2026-11-23

## Decision

- A gateway in the daemon connects to each app's own MCP server. For apps on this Mac it runs AppleScript.
- Bots get four tools: `apps_list`, `apps_find_tools`, `apps_use`, and `apps_request_connect`.
- Tokens stay in the macOS Keychain and never reach a bot.
- Each tool has a level: Always allow, Ask first, or Blocked. Sending mail or a message always asks.

## Reason

- Four search-and-call tools keep a bot's prompt small, however many apps are connected.
- A gateway keeps every token in one place and puts every changing call behind the same approval card.

## Rejected

- Giving each engine the apps' MCP servers directly. Tokens would sit in engine settings, and levels could not be enforced.
- Loading every app tool into every prompt.
- Storing tokens in the database.

# ADR 0009: One continuous chat per bot, with sessions underneath

Status: accepted, 2026-11-23

## Decision

- A bot has one continuous chat. Engine sessions sit underneath it.
- Reset conversation starts a new session and adds a divider. A change of connection or workspace does the same.
- Memory stays through all of these.

## Reason

- The owner asked for the teammate model: you talk to a bot, not to a list of threads.
- A session is an engine detail. The user should not have to manage it.

## Rejected

- Several threads for each bot.
- A task board as the main screen.

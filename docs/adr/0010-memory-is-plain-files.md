# ADR 0010: Memory is plain files that go into the prompt

Status: accepted, 2026-11-23

## Decision

- Each bot has a `MEMORY.md` in its home folder. `USER.md` holds facts every bot shares.
- Both go into the bot's prompt, capped at 8,000 characters each.
- Bots edit them through `memory_write` or directly. The user edits them in the Memory tab.

## Reason

- Plain files are easy to read, edit, back up, and trust. The user sees exactly what a bot remembers.
- It works the same on every engine.

## Rejected

- A vector database.
- Hidden memory that the user cannot read.
- Each engine's own memory feature.

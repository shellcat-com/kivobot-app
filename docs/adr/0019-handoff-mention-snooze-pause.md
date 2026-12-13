# ADR 0019: Hand-off and mentions through share grants, snooze apart from pause

Status: accepted, 2026-11-23

## Decision

- Context moves between bots in two ways. The user hands a chat off to another bot, or points at a bot with `@`.
- Both create a share grant. It lets the receiving bot read that one chat for a limited time.
- Snooze hides a bot until a time and never stops its work. Pause stops a bot from starting new work.

## Reason

- A grant makes access explicit, narrow, and easy to end.
- Keeping snooze apart from pause means that hiding a bot never stops a job without the user knowing.

## Rejected

- Bots reading any other bot's chat freely.
- Copying a whole chat into another bot's context.
- A bot starting a hand-off by itself.
- One mute switch that both hides and stops.

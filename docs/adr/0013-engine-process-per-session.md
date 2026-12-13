# ADR 0013: An engine process per bot session, stopped when idle

Status: accepted, 2026-11-23

## Decision

- Each bot session has its own engine process. It is a child of the daemon, in its own process group.
- An idle process is stopped after 2 minutes. The next message starts it again with the saved session id.
- The supervisor records each process and kills leftovers at startup, after it checks the pid's start time.

## Reason

- A process for each session keeps bots apart and makes Stop a clean kill of one tree.
- Stopping idle processes keeps a 16 GB Mac usable with many bots.

## Rejected

- One shared engine process for all bots.
- Keeping every engine process alive.
- Linux users or cgroups for isolation. macOS has neither.

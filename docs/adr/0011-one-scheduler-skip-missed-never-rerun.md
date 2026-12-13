# ADR 0011: One scheduler, missed routines skip, interrupted runs are never re-run

Status: accepted, 2026-11-23

## Decision

- One scheduler in the daemon runs every routine.
- A missed routine follows its policy. The default is `skip`. `run_once` runs one time, however many times were missed.
- A run that was active when the daemon stopped is marked `interrupted`. KivoBot never runs it again by itself.

## Reason

- A laptop sleeps and restarts. Repeating an action with side effects is worse than missing it.
- The user can run the work again with one click.

## Rejected

- Catching up every missed run.
- Running interrupted work again at startup.
- A `launchd` or `cron` job for each routine.

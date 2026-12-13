# ADR 0022: A KivoBot tool never holds a call longer than 4 minutes

Status: accepted, 2026-11-23

## Decision

- A KivoBot tool that waits holds the call for at most 4 minutes.
- If the answer has not come by then, the tool returns a note that the answer will come later.
- When the answer comes, KivoBot does what was waiting for it and queues the outcome to the bot as a `reply` run.
- Each adapter raises the engine's own limit for one tool call to 5 minutes for the `kivobot` server.

## Reason

- Some engines stop a tool call after a fixed time. Codex stops at 60 seconds unless `tool_timeout_sec` is set, and OpenCode has a `timeout` for each server.
- One rule works the same on every engine, costs nothing while it waits, and loses no answer.

## Rejected

- Holding a call until the user answers, however long that takes.
- A different workaround for each engine.
- A bot that polls in a loop.

# ADR 0001: One local daemon and a web UI

Status: accepted, 2026-11-23

## Decision

- One local process, `kivobotd`, owns bots, chats, the run queue, approvals, routines, memory, and the engine processes.
- It listens on `127.0.0.1` only. A React app talks to it over one WebSocket.
- There is no hosted service and no account with us.

## Reason

- The owner wants KivoBot to run on their own Mac, on the subscriptions they already have.
- One process can rebuild all state after a restart. The web app holds no state the daemon cannot rebuild.

## Rejected

- A VPS or a hosted backend. It needs a server and a password page.
- A desktop shell from the first day. It needs Rust builds that this Mac cannot carry during a parallel build.
- Several services that talk to each other.

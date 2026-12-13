# ADR 0007: One WebSocket with stored, ordered events and live deltas

Status: accepted, 2026-11-23

## Decision

- One WebSocket at `/ws` carries typed requests, stored events with a `seq` number, and live deltas that are not stored.
- After a reconnect the client asks for the events after its last `seq`.
- Streaming text goes out as live deltas. The daemon saves the growing text once a second.

## Reason

- Approvals and questions need a channel that works in both directions.
- Stored, ordered events let a reload or a reconnect catch up with nothing lost and nothing repeated.

## Rejected

- Server-sent events. They go one way only.
- Polling.
- Storing every text delta.

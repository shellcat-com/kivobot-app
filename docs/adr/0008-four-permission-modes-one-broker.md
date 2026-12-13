# ADR 0008: Four permission modes behind one approval broker

Status: accepted, 2026-11-23

## Decision

- Each bot has one of four modes: Read only, Ask first, Auto edit, or Full auto. Ask first is the default.
- Each mode maps to the engine's own controls in one data file, `packages/engine-kit/src/modes.ts`.
- One approval broker turns every engine's permission request into the same card, checks saved rules, and answers the engine.
- Full auto is off by default and is set for one bot behind a warning. It is the only mode that may start an engine with a bypass option.

## Reason

- The real gates are the engines' own approval protocols and sandboxes. A button drawn on top cannot stop an engine.
- One broker gives one card, one rule format, and one audit log.

## Rejected

- A tool broker with our own workers beside the engines.
- Bypass options as the default.
- A different approval screen for each engine.

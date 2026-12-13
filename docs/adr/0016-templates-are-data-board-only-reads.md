# ADR 0016: Bot templates are bundled data, and the team board only reads

Status: accepted, 2026-11-23

## Decision

- A bot template is data bundled with the app, one file each in `packages/core/src/templates/`.
- Creating a bot from a template makes a normal bot. The template has no hold on it afterwards.
- The team board is an optional view over `runs.list` and the events the app already receives. It adds no storage and no state of its own.

## Reason

- Bundled data needs no account and no download.
- A board that only reads cannot fall out of step with the runs.

## Rejected

- An online marketplace or a community gallery in the first build.
- A board that manages work or holds its own task state.
- A template that carries a login, a key, a chat, or a file path.

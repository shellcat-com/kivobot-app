# ADR 0014: Local git only, and a local review gate

Status: accepted, 2026-11-23

## Decision

- Git stays local until the owner asks for a remote. Nothing is pushed.
- Each task is one branch and one `--no-ff` merge by the lead.
- The review gate is local: the project checks plus a review by a second model. Greptile is not used.

## Reason

- The owner asked for local only, and for no Greptile.
- One merge commit for each task makes a bad task one command to revert.

## Rejected

- Pull requests on a hosted remote.
- The `greploop` and `greploop-apps` skills.
- Uploading evidence to a public host.

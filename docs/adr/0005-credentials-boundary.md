# ADR 0005: The credentials boundary

Status: accepted, 2026-11-23

## Decision

- KivoBot never reads, copies, logs, or stores a provider credential.
- Sign-in runs in the provider's own command, in a terminal whose bytes are not parsed, logged, or stored.
- KivoBot never bundles or modifies an engine binary, and never offers a sign-in button of its own. Engine names appear only as plain text.
- API-key variables are removed from engine environments unless the connection is an API-key connection.
- For a connection KivoBot stores only: signed in or not, the sign-in method, and a plan label.

## Reason

- The rules come from the providers' published terms. See master plan 7.2.
- Anthropic lets a user sign in to the unmodified program with their own plan. It does not let a third party offer that login or handle the credentials.
- OpenAI allows app-server sign-in for local and open-source apps.
- A stray API key must not switch billing without the user knowing.

## Rejected

- Reading tokens from `~/.claude`, `~/.codex`, or the Keychain.
- A sign-in flow of our own.
- Storing the output of `claude setup-token`.
- Shipping an engine inside KivoBot.

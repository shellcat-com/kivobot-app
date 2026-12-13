# ADR 0015: Settings, Providers, and Appearance follow T3 Code's screens

Status: accepted, 2026-11-23

## Decision

- The Settings dialog, the Providers pane, and the Appearance pane follow the layout and behaviour of T3 Code's screens, from the owner's screenshots in `docs/design/reference/t3code-settings/`.
- The components, tokens, theme names, and wording are our own.
- Six themes ship: Kivo, Graphite, Moss, Canyon, Orchid, and Paper. Kivo is the default.

## Reason

- The owner asked for these screens.
- T3 Code is MIT licensed. It is used as a layout reference only.

## Rejected

- Cloning T3 Code or copying its components.
- Provider logos. Engine names appear as plain text only.
- Showing the signed-in email.
- Editing and importing themes in the first build. That is milestone 2.

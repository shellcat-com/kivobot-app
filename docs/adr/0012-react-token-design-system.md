# ADR 0012: React with a token-based design system

Status: accepted, 2026-11-23

## Decision

- The UI is React 19 with Vite, Tailwind CSS 4, and Radix primitives.
- Components read design tokens, which are CSS variables. They never hold a fixed colour.
- The layout follows the Grok Bot interaction model for now, at the owner's request: a bot roster, one chat for each bot, and a details panel.
- The name, tokens, avatars, and copy are KivoBot's own.

## Reason

- Tokens let the owner's final design replace values and view components without touching hooks or protocol code.
- A standard stack is fast for parallel agents to build on.

## Rejected

- The "Calm Control Room" direction from the earlier plan. The owner said to ignore it.
- Copying assets or wording from Grok Bot or superbot.
- A plain JavaScript UI with no design system.

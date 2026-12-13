---
name: evidence-driven-testing
description: What proof fits which kind of change in KivoBot, and how to capture and report it. Use before committing or handing off, and whenever you fix a bug.
---

# Evidence-driven testing

A claim without output counts as untested. Show what you ran and what it printed.

## Proof that fits the change

| Change | Proof |
|---|---|
| Logic in core, the store, connections, or a tool | Output of `bun test`, with the test names for each area. Use a fake clock where time matters |
| An engine adapter | A replay test: recorded engine output maps to the expected `EngineEvent` list. A test that asserts the exact options for each permission mode |
| A screen or a component | Component tests from fixtures, plus headless Playwright screenshots in dark and light themes |
| A responsive layout rule | Screenshots at 1440, 1000, and 390 px wide |
| Cross-platform code (Linux, Windows, mobile) | Run on the target OS (or CI runner) where possible. If only unit-tested with mocked OS values, mark it "untested on <OS>" |
| A security rule | A test that tries the forbidden thing and is refused |
| A live engine | One short turn on the cheapest model, opt-in with `KIVO_LIVE=1` |

## When you fix a bug

1. Reproduce it first. Save the failing output or screenshot.
2. Write a test that fails for the same reason.
3. Fix it.
4. Show the test passing.

## Privacy in logs and test output

- Never include real email addresses, account IDs, tokens, or private home paths in committed fixtures or reports. Redact `/home/<user>` or `/Users/<user>` to `~`.
- Delete temporary build and test output you no longer need.

## Before committing or handing off

1. `bun run check`: typecheck, Biome, and unit/integration tests.
2. `git diff --check`: whitespace.
3. `bun run e2e` when UI, daemon HTTP/WS, or user flows changed.
4. Quote real commands and counts. Say "not tested" for anything you did not run, and say why.
5. Never report a result you did not run.

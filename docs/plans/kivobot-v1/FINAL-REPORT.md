# KivoBot v1 build: final report

Written 2026-11-23 at 10:35, at the end of the build. The build started at 02:20 the same day, so it took about 8 hours 15 minutes, against a plan of about 14.

## The short version

All 27 tasks are built, reviewed by a second AI model, and merged into `main`. Nothing was pushed or published.

| Check | Result |
|---|---|
| `bun run check` (typecheck, lint, unit and integration tests) | Passes: 1,951 tests, 0 failures |
| `bun run e2e` (browser tests with the mock engine) | 96 passed, 2 flaky, 5 skipped. The 2 flaky ones pass 3 times out of 3 when run alone |
| Live check on your real AI programs | Passed. Kivo on Claude Code, Researcher on Codex, and Scout on OpenCode's free DeepSeek model each answered |
| Accessibility (axe) | No serious or critical problems on any screen, in all six themes, at three widths |
| `bun run doctor` | Sees all three programs, prints no account details |

## How to start it

```sh
cd kivobot
bun install
bun run dev
```

The app opens in your browser. The first run asks your name and which program Kivo runs on. `docs/demo.md` walks you through an eight-step demo.

## What works

- Bots on Claude Code, Codex, and OpenCode with free models. Each bot sees only KivoBot's own tools: your claude.ai connectors, your Codex MCP servers, and your OpenCode plugins and servers are kept out.
- Chat with live answers, tool activity, and "allow or deny" cards. Read only, Ask first, Auto edit, and Full auto (off until you allow it in Settings).
- Providers and Appearance screens like T3 Code's, six themes, and the paper-fold avatars.
- Bots that ask each other, memory you can read and edit, schedules, ten ready-made bots, and the team board with Pause all.
- Apps: the gateway, the Apps screens, bot tools for apps, and Notes, Reminders, Calendar, Contacts, Mail, and Messages on this Mac.
- The bot menu, snooze, pause, hand-off, and `@` mentions.
- Helpers: a bot can use other models for part of a job, and "Check with another model" on any answer.
- Recovery: a crash or a restart never loses history and never repeats a risky action.

## What is not tested yet, and needs you

1. **Signing in to an online app** (Notion, Linear, and the others). The sign-in flow is tested only against fake servers on this Mac. The first real sign-in needs you.
2. **The Mac apps.** No script has run against your real Notes, Calendar, or Mail, because macOS shows a permission prompt the first time, and nobody was here to answer it. The scripts are checked for syntax only. Try Notes first.
3. **Cursor and Grok Build.** They are not installed on this Mac, so their support is built from their documents and marked untested.

## Known problems, for the next milestone

| Problem | Effect |
|---|---|
| Two browser tests are flaky under load (a second-opinion sheet on a phone-width screen, and one Esc test) | None for you. They pass when run alone |
| The address check for apps can be fooled once by a web address whose name changes in a split second | Low. Built-in apps use fixed public addresses |
| The app recognises its own "Save" cards by their title | An outside agent could, in a rare case, show "Save / Don't save" on its own card. The card still shows its full title |
| A helper's card is relabelled a moment after it appears | The model name changes from its short id to its full name |
| A helper's result can be lost if the app restarts before the bot's next message | Rare |
| The accessibility check still reports two moderate items (unnamed regions in pop-ups, and three areas named "Bots") | No serious issue |

Every decision made during the build is in section 17 of [02-master-plan.md](02-master-plan.md), with the date.

## How the build went

- 27 tasks on Claude Opus 5.5 and Sonnet 5.5, three threads at a time. The lead ran on Fable 5.2 for the first hour and on Opus 5.5 after that.
- Every task got a second review: Codex for the 13 riskiest tasks, Fable 5.2 for the rest. The reviews found real problems in almost every task, including security issues in the apps gateway and the bot tools. All blockers were fixed before merging.
- One of your free Codex resets was used, at 05:2x, when Codex reached 91% of its 5-hour limit. Two are left.
- Two process slips, both fixed: one task stopped every Codex background process on the Mac during testing, and two tasks closed every cached test browser. Agents were told to stop only their own processes after that. One thread was stuck for about 50 minutes on a safety prompt that only you could answer; it was restarted with a different approach.
- 151 commits on `main`, local only. About 115,000 lines of TypeScript across 1,189 files, with 128 test files.

## What I need from you

1. Try it: `bun run dev`, then follow `docs/demo.md`.
2. When you are ready, connect one online app and try one Mac app (Notes is the safest), so the parts that need you get their first real test.
3. Tell me what to change, or what to build next. Milestone 2 starts with the Mac app window.

## UI round 1, after the owner's review (2026-11-23, afternoon)

The owner tried the app and asked for a more premium look. Plan: `tasks/T27-T29-ui-round-1.md`.

| Task | What changed |
|---|---|
| T28 | Settings is a Mac-style sheet with a full-height rail, a slim header, and a centred column. Deeper dark themes, paper-white light themes, a blurred backdrop, and a folded-paper mark on the open section |
| T27 | Folded-paper theme swatches. The light look and the dark look are picked separately. New theme (two colours, live preview, readability check with Fix, pick from the screen), Import theme (Open VSX search, VS Code or KivoBot files, pasted JSON), and copy, edit, export, delete |
| T27b | A theme's own CSS may only set its colour tokens. A security check showed wider CSS could hide what an approval card says |
| T29 | Real logos: simple-icons for most online apps, the site's own icon for the rest, and the installed app's icon for Mac apps. The Apps list no longer hides its first rows |
| T30 | The first Esc closes a dialog opened from a message action. The palette keeps focus when the board opens a chat |

Checks on `main` after the round: `bun run check` passes (2,094 tests), and `bun run e2e` passes 113 with 5 skipped and none failing.

Snapshots (attach a window to a message) wait for attachments in milestone 2.

# KivoBot milestone 2: report

Written 2026-11-24 by the lead, at the end of milestone 2. The plan is in
[M2-plan.md](M2-plan.md), the task packets in [T35-T37-wave-b.md](T35-T37-wave-b.md) and
[T38-T46-wave-c.md](T38-T46-wave-c.md). Nothing was pushed or published.

## The short version

Milestone 2 is built. Sixteen tasks (T31 to T46) are merged into `main`, each with a second
review by another model and a fix round. The milestone ran from about 15:00 on 2026-11-23 to
the early hours of 2026-11-24.

| Check | Result |
|---|---|
| `bun run check` (typecheck, lint, unit and integration tests) | 2,967 pass, 0 fail |
| `bun run e2e` (browser tests, mock engine) | 236 pass, 6 skipped, 0 fail (18 min) |
| `bun run desktop:build` | `KivoBot.app`, about 5.5 MB |

## What was built

| Wave | Task | What you get |
|---|---|---|
| A | T31 | Runs no longer sit "Queued" on this Mac: the memory hold waits only at critical pressure |
| A | T32 | A sidebar that folds to a slim rail, round search and new-bot buttons, last-message rows, and "Your menu" with a usage summary |
| A | T33 | A model picker with a program rail, favourites (⌘1–9), effort, "Switch this bot" and "Ask once" |
| A | T34 | Faster Mail search and reading, the real model name on helpers, and a live helper check (Codex wrote, Claude reviewed) |
| B | T35 | Settings: Usage (30-day chart, limits per program), Notifications, Keyboard shortcuts, Data (export, clear with undo), New bots |
| B | T36 | The Mac app: its own window, Dock badge, native notifications, starts and stops the background program |
| B | T37 | Attachments (drag, paste, pick) and Snapshots of a window |
| C1 | T38 | Search across every chat (⌘⇧F) and a History list per bot |
| C1 | T39 | Undo a run's file changes, undo your own changes for 10 seconds, and spending limits |
| C1 | T40 | Eight more agent programs and custom agents, "Set up a free model", update info, program settings in the Keychain |
| C2 | T41 | Group chats with `@` names and a lead bot |
| C2 | T42 | A browser per bot, with a Screen tab and Take over, behind site approval cards |
| C2 | T43 | Skills (shared know-how for bots) and Workflows (saved multi-bot jobs with a review step) |
| C3 | T44 | Calendar and Reminders through a small EventKit helper; a repeating event changes one day unless the bot asks for every repeat |
| C3 | T45 | "Find more apps" from the official MCP registry, sign-in for apps that need a known client, and address pinning on every outside connection |
| C3 | T46 | Twelve known small problems, a strict accessibility tour, and a keyboard and 200 % zoom pass |

## Security work that came out of the reviews

Every task had a second review. These are the ones that mattered most, all fixed before merge:

- A theme's own CSS could hide what an approval card says; it is now limited to colour tokens (UI round 1).
- Undo could delete a folder outside the workspace through a link; every folder on the way is now checked (T39).
- The Keychain tool split long values into a second command; values are now capped and checked (T40).
- Program settings could load other code or switch billing; a deny-list now refuses them (T40).
- A bot's browser could be redirected to the home network; every connection goes through a checking proxy that connects only to the checked address (T42).
- Typing into a password field could slip past the card through key names; every key now asks (T42).
- Deleting one day of a repeating event deleted the series; the card now says which (T44).
- Searching common words froze the app for seconds; search now picks the page first (T38).

## Not tested yet, and needs you

1. The Mac app, clicked by a person. Builds and quits were tested; the screen was locked during the build, so menus and the window were not clicked.
2. Notifications permission for the Mac app (macOS asks once).
3. Calendar and Reminders through the new helper on your real calendars (macOS asks once). Nothing touched them in tests.
4. A bot using its browser on a real site, and Take over by hand.
5. The eight new agent programs: none is installed here (Antigravity is, but has no ACP mode yet).
6. Sign-in for apps that need a client file: it needs a public web address.
7. A real group chat and a real workflow on your own programs.

## Known limits

- Group messages carry text only; files go to a bot's own chat.
- The Mac app runs the background program from this repository with Bun; a self-contained download is milestone 3.
- A small gap remains between checking a bot's downloads folder and writing the file (no `openat` in Node).
- Restarting a rebuilt Calendar helper may make macOS ask for access again.

## Numbers

- 56 commits on `main` since the M2 plan; about 79,000 lines added across 575 files.
- The repository: about 183,000 lines of TypeScript, 1,600 of Rust, 600 of Swift, 1,566 files, 214 test files.
- Migrations: 0002 (skills and workflows), 0003 (groups), 0004 (approval origin).

## What I need from you

1. Try it: open the test copy link, or `open apps/desktop/src-tauri/target/release/bundle/macos/KivoBot.app`.
2. Allow notifications and Calendar access when macOS asks, if you want those.
3. Tell me what to change, or whether to plan milestone 3 (a signed download, start at login, auto-update, phone access, then Windows and Linux).

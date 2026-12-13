# KivoBot milestones 3 and 4: final report

Written 2026-11-24 by the lead, at the end of the overnight run the owner asked for ("if the
milestone 3 is done … don't wait for me to go the 4, 5 and all"). Plans:
[M3-plan.md](../m3/M3-plan.md), [M4-plan.md](M4-plan.md), and for M4 the owner's UI round 3
packets [T47-T52-ui-round-3-packets.md](../m2/T47-T52-ui-round-3-packets.md). Nothing was pushed
or published.

## The short version

| Milestone | Status |
|---|---|
| M3 Reach | Built and merged: a self-contained Mac app, phone access on the home network, a DMG installer with release checks, auto-update and start at login (both off until set up), Windows and Linux code paths (untested) |
| M4 Final UI and UX | Built and merged as UI round 3 (T47 to T52), from the owner's own reviews; **the lead's proposal for the owner to review** |
| M5 | Not in the plan, so nothing was built |

| Check on `main` | Result |
|---|---|
| `bun run check` | 3,764 pass, 0 fail |
| `bun run e2e` | 304 pass, 6 skipped, 0 fail |
| `bun run desktop:build` | builds |
| Reply quality (12 tasks, both programs) | 21 of 24 rows meet the bar (was 19); average 4.32 → 4.50 (Claude Code), 4.41 → 4.59 (Codex). See [UI-ROUND-3-REPORT.md](../m2/UI-ROUND-3-REPORT.md) |

## Milestone 3

| Task | What you get |
|---|---|
| T53 Self-contained app | `KivoBot.app` runs without this repository or a Bun install: the daemon is compiled into the app (`bun run app:build`, 84 MB). Data in `~/Library/Application Support/KivoBot`. It ignores `bunfig.toml` and `.env` in your home folder, never loads files from outside itself, and says "KivoBot is damaged" instead of falling back to another copy |
| T54 Phone access | Settings → Phone, off by default. Home network only, over HTTPS with KivoBot's own certificate, an 8-digit one-time code with a QR code, per-phone Revoke, and an optional "cards only" level. A Mac notification every time it is turned on or a phone pairs. Two security reviews (Fable and Codex) and two fix rounds |
| T55 Windows and Linux | Code paths and build configs, behind one platform module. **Never built or run on those systems; untested.** `docs/platforms.md` lists what works, what is hidden, and the known risks |
| T56 Installer | `bun run dmg:build` makes `KivoBot_0.1.0_aarch64.dmg` (21 MB) with the app, an Applications link, and "Read me first.txt" with the "Open Anyway" steps. `bun run release:check` runs every check, builds the DMG, scans it for files that must not ship, lists licences, and prints a table. It never uploads. `bun run version:bump` and a CHANGELOG |
| T57 Updates and login | Auto-update through Tauri's updater (signed bundles, a `latest.json` feed, Settings → About), tested end to end against a local feed only. Start at login in Settings → General, off by default |

## Milestone 4 (UI round 3)

The message box, the sidebar, replies that read as documents, pages a bot can share, one-click
updates for the agent programs, better bot tools, and a measured quality test. Details and the
before/after scores are in [UI-ROUND-3-REPORT.md](../m2/UI-ROUND-3-REPORT.md).

## What the owner's rules left out (said plainly)

| Usually in a release | Not done, because |
|---|---|
| Developer ID signing and Apple notarisation | They need a paid Apple Developer account, and the rules forbid accounts and spending. The app is ad-hoc signed; the first open needs "Open Anyway" once in System Settings → Privacy & Security, as the read-me in the DMG explains |
| Hardened runtime | It needs a Developer ID. Without it, code could be injected into the app through environment variables by something already running as you (recorded in the app's README) |
| Live auto-update | It needs releases hosted online, and the rules forbid publishing. The updater is built and tested against a local feed; it stays off until an update address is set |
| Windows and Linux builds | This Mac cannot build or run them, and no CI was pushed |
| A public download | Not published |

## Things that need you

1. **Back up the update signing key**: `~/.kivobot-release/` and its Keychain password (service
   `app.kivobot.release`). It was rotated on 2026-11-24 because a test had used the first key;
   nothing was ever released with the old one. If this key is lost, future updates cannot reach
   copies that trust it.
2. **Licences before any public release**: the Claude Agent SDK uses Anthropic's own terms, not
   an open-source licence; JavaScriptCore inside Bun is LGPL-2.1; licence notices do not ship
   inside the app yet. `release:check` marks these "owner must decide".
3. **Try by hand** (the screen was locked overnight, so no one clicked these):
   - open the Mac app and click around;
   - Settings → Phone with a real phone (Safari may need a certificate profile; see below);
   - a page with an interactive chart inside the Mac app;
   - a bot's browser on a real site.

## Known limits

| Limit | Effect |
|---|---|
| Phone: Safari and self-signed certificates | Safari may refuse the live connection even after you accept the warning. The fix would be a small certificate profile installed on the phone |
| Phone: a slow-reading device on the Wi-Fi | Can hold a few connections for up to 30 seconds; a different server would be needed to close it fully |
| Phone: the Mac's address changes | The phone has to pair again |
| Pages: WebRTC | Chromium does not honour the setting that should block it, so a shared page could still leak a little data that way. A bot that wants to leak data could already do it with its own tools. Recorded in ADR 0023 |
| Web search | Keyless Wikipedia search by default; Tavily only if you add your own free key. Fare and booking sites block automated readers, which is why the flight task still misses |
| Updates | OpenCode v2 (`@opencode/cli`) shows the manual steps, not an Update button; Gemini's Homebrew formula stops installing on 2026-12-18 |
| Windows | App sign-ins use the macOS Keychain store and would fail; T57 updates and login are Mac-only |

## How the night went

- 18 tasks (T47 to T57 plus T52a and T52b, and two lead fix branches), each with a second review
  by another model and at least one fix round. Phone access had two models review it.
- The owner's UI round 3 went ahead of the rest of M3 because it was the owner's main goal; the
  Windows and Linux task was paused once to free a thread for the quality baseline, then
  restarted from main.
- Merges needed hand fixes when parallel tasks touched the same files: contract counts, the
  build script (T56 and T57), the phone allow-list (T49, T50, T51, T52b), and two test fixtures.
- Night-time bugs in tests were fixed: two snooze tests failed between midnight and 6 AM.
- The owner's test copy was stopped once by the 2-hour limit on background jobs and was restarted
  as a detached process.
- About 63 commits and 55,000 lines added on `main` since the M2 report.

## Try it

- Browser test copy: the link the lead sent last, or `bun run dev` from the repo.
- Mac app: `open apps/desktop/src-tauri/target/release/bundle/macos/KivoBot.app` (dev build), or
  build the self-contained one with `bun run app:build`, or the installer with `bun run dmg:build`.

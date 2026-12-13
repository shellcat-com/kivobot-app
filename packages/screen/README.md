# Screen

A browser per bot (M2, T42). playwright-core drives the Chromium the browser tests already
cache in `~/Library/Caches/ms-playwright`. Nothing is downloaded. When that Chromium is
missing, the feature says so and stays off.

- `ScreenManager` opens one browser per bot, with a persistent profile in
  `<data>/bots/<botId>/browser/profile`. At most 2 are open at once; each closes after 10
  idle minutes. `state.json` beside the profile holds the bot's switch and allowed sites.
- The rules come from `@kivobot/core/screen`: a new site asks the user, a password field
  always asks (any key but Tab, Enter, Escape, the arrows, and Backspace; a field stays a
  password field after "show password", see `password-guard.ts`), local addresses ask with a
  warning, metadata and link-local addresses and names that do not resolve are refused.
- Every connection goes through a SOCKS5 proxy on 127.0.0.1, one per open browser, so
  redirects, frames, and workers cannot reach the local network either. The proxy resolves
  each name once and connects to that exact address. A site allowed while public is asked
  about again if it later resolves local.
- Downloads and screenshots go into the workspace's downloads/ and screenshots/ as new files
  that follow no link, at most 200 MB each and 500 per folder.
- At start the daemon stops Chromium processes a previous daemon left running with a
  profile under <data>/bots/ (`sweepOrphans`).
- Frames go to the Screen tab as `screen.frame` live events, about 5 a second, only while a
  page watches.

Tests: `bun test packages/screen` uses a fake browser. The real Chromium runs only when asked:

```sh
KIVO_SCREEN_LIVE=1 scripts/heavy-lock.sh run t42 -- bun test packages/screen/src/chromium.live.test.ts
```

Add `KIVO_SCREEN_WINDOW=1` to also open the sign-in window for about two seconds.

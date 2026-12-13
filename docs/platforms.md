# KivoBot on Windows and Linux

Written for M3, task T55. KivoBot is built and tested on macOS only. The code has Windows and
Linux branches so those builds need no redesign, but **no Windows or Linux build has ever
been made or run**. Nothing below works until someone builds it on that system and tests it.

Every branch is in one place: `@kivobot/engine-kit/platform`
(`packages/engine-kit/src/platform/`) for the daemon and the scripts, and
`apps/desktop/src-tauri/launcher/src/platform.rs` for the app. Unit tests run each branch on
the Mac with the system passed in (`platform.test.ts`, `platform.rs` tests).

## What each system does

| Area | macOS (tested) | Windows (untested) | Linux (untested) |
|---|---|---|---|
| Data folder | `~/Library/Application Support/KivoBot` | `%APPDATA%\KivoBot` | `$XDG_DATA_HOME/kivobot`, else `~/.local/share/kivobot` |
| Engines start | new process group (setsid) | attached, no console window | new process group (setsid) |
| Engines stop | SIGTERM to the group, then SIGKILL | the tree is read by parent links and checked by start times, then `taskkill /PID <pid> /F` for each process (always forced) | as macOS |
| Process list | `ps` | PowerShell `Get-CimInstance Win32_Process` | `ps -e` (procps) |
| System programs | by name or fixed path | full path under `%SystemRoot%` (else `C:\Windows`): `System32\taskkill.exe`, `tasklist.exe`, `rundll32.exe`, `System32\WindowsPowerShell\v1.0\powershell.exe`, and `explorer.exe` in the Windows folder itself | by name on PATH |
| PATH for engines | login shell, then the usual folders | the app's own `Path`, then npm, Bun, scoop folders | login shell, then `~/.local/bin`, `/usr/local/bin`, `~/.bun/bin`, `/snap/bin` |
| Program names on PATH | bare name | bare name plus each PATHEXT ending (`claude.cmd`) | bare name |
| Provider values | Keychain (`security`) | Credential Manager (PowerShell, PasswordVault) | Secret Service through `secret-tool`; without it every value is refused with a message saying what to install |
| App sign-ins (apps gateway) | Keychain through `Bun.secrets` | Credential Manager (`PasswordVault` via `systemSecretStore`, unit-tested) | Secret Service (`secret-tool` via `systemSecretStore`, unit-tested) |
| Memory pressure | `sysctl kern.memorystatus_vm_pressure_level` | none: runs are never held for memory | `/proc/pressure/memory` (critical at full avg10 ≥ 10, warning at some avg10 ≥ 10) |
| Keep awake | `caffeinate -i -w` | none | `systemd-inhibit` around `tail --pid` |
| Open a link | `/usr/bin/open` | `rundll32 url.dll,FileProtocolHandler` | `xdg-open` |
| Reveal a file (daemon route) | Finder, file selected | File Explorer, file selected: `explorer.exe /select, <path>`, the path as its own argument so one with spaces works | the file's folder in the file manager |
| Auto-update and start at login (T57) | yes (LaunchAgent + updater) | autostart via `tauri-plugin-autostart`, updater cross-platform relaunch (untested) | autostart via `tauri-plugin-autostart`, updater cross-platform relaunch (untested) |
| Phone access notice | `osascript` notification | none: the notice is only logged | `notify-send` |
| App and site icons | redrawn by `sips` | letter tile (glyph tiles still drawn) | letter tile (glyph tiles still drawn) |
| Cached Chromium (Screen) | `~/Library/Caches/ms-playwright` | `%LOCALAPPDATA%\ms-playwright` | `$XDG_CACHE_HOME` or `~/.cache/ms-playwright` |
| Bundled files | `Contents/Resources/kivobot-files` | `kivobot-files` next to `kivobotd.exe` | `usr/lib/KivoBot/kivobot-files` or `usr/lib/kivobot/kivobot-files`, else next to the program |
| Closing the window | hides it; the Dock icon brings it back | quits | quits |
| Notifications and badge | Tauri notification plugin, Dock badge | Tauri notification plugin; Tauri has no badge on Windows | Tauri notification plugin; badge only where the desktop supports it |

## Hidden off a Mac

These are Mac features. Off a Mac they do not show, and the daemon refuses them.

- The This Mac apps (Mail, Notes, Calendar, Reminders, Contacts and the others): left out of
  the apps catalogue, and their providers are not registered.
- The Calendar helper (EventKit, built with swiftc).
- Snapshot a window (`screencapture` and CoreGraphics): the button shows only on a Mac, and
  the daemon answers "unsupported" elsewhere.
- System Settings privacy pages (Screen Recording, Calendars, Reminders).
- Reveal in file manager: shown on all desktop OSes ("Reveal in Finder" on Mac, "Show in file manager" on Linux and Windows).

The page decides what to show from the browser's own system. A browser on a Mac that talks
to a Windows or Linux daemon (through phone access) would still show Snapshot and Reveal; the
daemon then refuses Snapshot, and Reveal opens on the computer that runs the daemon.

## Builds and installers

Nothing here has been built. The files are ready for someone on each system.

| File | What it is |
|---|---|
| `apps/desktop/src-tauri/tauri.windows.conf.json` | NSIS and MSI installers, per-user install, WebView2 bootstrapper |
| `apps/desktop/src-tauri/tauri.linux.conf.json` | AppImage and deb, deb depends on WebKitGTK 4.1 and GTK 3 |
| `apps/desktop/src/platform-build.ts` | the self-contained build for Windows x64, Linux x64 and Linux arm64 |
| `.github/workflows/ci.yml` | CI workflow running `bun run check` on Linux and `cargo check`/`cargo test` on Linux, Windows, and macOS |
| `.github/workflows/desktop-builds.yml` | Manual/tag workflow building `.deb`/AppImage, NSIS/MSI, and `.dmg` installers |
| `.github/workflows/mobile-builds.yml` | Manual/tag workflow testing `apps/mobile`, building Android APK on Linux and iOS simulator build on macOS |

Tauri merges `tauri.<system>.conf.json` by itself on that system. `platform-build.ts` then
adds `tauri.app.conf.json`, as `bun run app:build` does on a Mac. Run on Windows or Linux:

```sh
bun run apps/desktop/src/platform-build.ts            # builds
bun run apps/desktop/src/platform-build.ts --dry-run  # prints the steps, on any system
```

It compiles the daemon with `bun build --compile --target=bun-windows-x64`,
`bun-linux-x64` or `bun-linux-arm64`, names the sidecar for the Rust target
(`kivobotd-x86_64-pc-windows-msvc.exe`, `kivobotd-x86_64-unknown-linux-gnu`,
`kivobotd-aarch64-unknown-linux-gnu`), stages the web app, the migrations and
playwright-core (not the Mac scripts or the EventKit source), and on Windows makes
`target/app-stage/icon.ico` from `icons/128x128@2x.png`. On a Mac it stops and points to
`bun run app:build`.

Needs on each system: Bun 1.3.14, Rust stable, and Tauri's own needs (WebView2 and the MSVC
build tools on Windows; WebKitGTK 4.1, GTK 3, librsvg and patchelf on Linux). None of these is
installed or checked here.

## Untested, and known gaps

Everything in the Windows and Linux columns above is untested. Known risks:

1. **Windows stops are forced.** Windows has no SIGTERM for console programs, so an engine is
   ended with `taskkill /F` and gets no time to clean up. Windows gives a dead process's pid
   to new ones, so KivoBot does not use `taskkill /T`. It reads the process list, keeps a
   child only when it started no earlier than its parent, and ends each kept process by
   itself. A child whose parent already exited cannot be checked and is left running, and so
   is one whose start time Windows does not give. The app's own stop of the daemon
   (`launcher/src/platform.rs`) has no process list and still uses `taskkill /T /F`.
2. **Windows `.cmd` engines.** npm installs `claude.cmd` and `codex.cmd`. Starting a `.cmd`
   file without a shell may fail with Bun; it has never been tried.
3. **Windows process list speed.** Each read starts PowerShell (about half a second or more).
   The supervisor reads it for start-up checks and leftover runs, and every stop of a tree
   reads it once.
4. **Windows Credential Manager** is reached through PowerShell's WinRT PasswordVault class.
   It needs Windows PowerShell 5.1 (`powershell.exe`).
5. **Linux without systemd** has no keep-awake; without libsecret's `secret-tool`, provider
   values cannot be saved (the page says why).
6. **Linux resource folder.** Tauri's deb and AppImage put resources under `usr/lib/<name>`;
   both `KivoBot` and `kivobot` are tried.
7. **Linux memory thresholds** (10% stall) are a first guess.
8. **Wording.** Much of the page says "this Mac" (for example "on this Mac" in Your menu and
   Diagnostics). Windows and Linux copy is not written.
9. **Window buttons and fonts.** The design names Segoe UI Variable and Adwaita Sans and keeps
   the system's own window buttons; neither has been seen on those systems.
10. **Rust.** `cargo check` passes for the Mac only. The `cfg(windows)` code in
    `launcher/src/platform.rs` has never been compiled. No cross-compilation target is
    installed here.
11. **App sign-ins off a Mac (implemented, untested on real hosts).** `createAppGateway` now uses `systemSecretStore` (`packages/app-gateway/src/secrets/index.ts`), backed by `secret-tool` on Linux and `PasswordVault` on Windows. Unit-tested with fake runners; not yet run on Linux or Windows hosts.
12. **Auto-update and start at login off a Mac (implemented, untested on real hosts).** `login.rs` and `updates.rs` now gate macOS-only LaunchAgent/translocation/`/usr/bin/open` paths behind `#[cfg(target_os = "macos")]` and use `tauri-plugin-autostart` and `app.restart()` on Linux and Windows. Compiles on macOS; Linux and Windows compilation is checked by `.github/workflows/ci.yml`.
13. **Windows Reveal and commas.** Explorer splits `/select,` from the path at the comma, so
    a path that has a comma of its own may open the wrong folder.

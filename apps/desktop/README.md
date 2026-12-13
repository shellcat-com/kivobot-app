# KivoBot for Mac

A Tauri 2 window around kivobotd. It has a Dock icon, a "needs you" badge, and native
notifications. There are two builds:

| Build          | Command                 | The daemon                                              |
| -------------- | ----------------------- | ------------------------------------------------------- |
| Self-contained | `bun run app:build`     | Compiled into the app. Needs no repository and no Bun   |
| Development    | `bun run desktop:build` | Run with Bun from the repository the app was built from |

## The self-contained app

```sh
bun run app:build
bun run app:smoke --screenshots .artifacts/app
open apps/desktop/src-tauri/target/self-contained/release/bundle/macos/KivoBot.app
```

`app:build` takes the heavy lock itself. It builds the web app, compiles the daemon with
`bun build --compile` (Bun 1.3.14, pinned in `src/app-build.ts`; the build stops on another
version), and builds the app with `tauri.app.conf.json` on top of `tauri.conf.json`, into its
own Cargo folder (`target/self-contained`). It signs ad hoc (`codesign -s -`, no Apple account)
and checks the signature. `tauri build` gets no `APPLE_*` and no `TAURI_SIGNING_*` variable
from the shell, so it cannot sign with an identity or notarise. Apple silicon only.

The daemon is compiled with `--no-compile-autoload-bunfig --no-compile-autoload-dotenv`, so it
reads no `bunfig.toml` and no `.env` from the folder it runs in. The Rust build remaps the
home folder to `~` (`--remap-path-prefix`), so the app does not name whoever built it.

Inside the app:

- `Contents/MacOS/kivobot`: the window.
- `Contents/MacOS/kivobotd`: the compiled daemon. With `--kivobot-helper=acp-bridge` or
  `--kivobot-helper=probe-runner` it runs one of its helper scripts instead.
- `Contents/Resources/kivobot-files/`: what the daemon reads at run time.
  - `web/`: the built web app.
  - `migrations/`: the database migrations.
  - `mac-scripts/`: the Mac apps' scripts.
  - `eventkit/`: the Calendar helper's source. The daemon builds it on first use with Xcode's
    swiftc, as before.
  - `playwright-core/`: the Screen feature's driver. Chromium itself is not shipped.

The daemon finds that folder from its own place (`../Resources/kivobot-files`) and from
nowhere else. No variable moves it, and the compiled daemon does not read `KIVOBOT_WEB_DIR`.
The rule is in `packages/engine-kit/src/app-bundle`.

`app:smoke` copies the app to a new temp folder, then runs it with a scratch data folder and a
PATH that holds only the engine programs (linked into one folder) and the system folders. It
checks the daemon alone (start, web app, first-run screen, engine checks, stop) and the whole
app (window loads the page, SIGTERM, nothing left running). It also runs the daemon in a
folder with a planted `bunfig.toml` and `.env` and checks that neither is loaded, and checks
that the two programs do not hold the home folder's path. `--screenshots <dir>` saves the
first-run screen through the browser tests' cached Chromium. The window itself can be captured
only when the terminal has Screen Recording permission.

The app keeps its data in `~/Library/Application Support/KivoBot`, as the development app
does. It never reads or moves `.kivobot-dev`.

### Security notes

- The app trusts its files by where they are. It does not check what is in
  `Contents/Resources/kivobot-files/` or in `Contents/MacOS/kivobotd` before it uses them. A
  copy in a folder the user can write to (Downloads, the Desktop) can be changed by any
  program that runs as that user. Keep the app in `/Applications`.
- The signature is ad hoc. It names no developer, and macOS does not check it against Apple.
  There is no notarization.
- Hardened runtime is off, because there is no Developer ID to sign with. So a `DYLD_`
  variable set when the app opens can still load other code into the app itself. This is a
  known limit. The app does remove every `DYLD_` variable before it starts the daemon.
- The daemon does not get `DYLD_*`, `BUN_BE_BUN`, `BUN_OPTIONS`, `BUN_INSTALL`,
  `NODE_OPTIONS`, `KIVOBOT_RESOURCES_DIR`, or `KIVOBOT_WEB_DIR` from the app's environment.
- If `Contents/MacOS/kivobotd` is missing or cannot run, the starting page says "KivoBot is
  damaged. Download it again." The app does not look for a repository or a Bun to use instead.

## The DMG and the release check

```sh
bun run dmg:build        # the self-contained app, then the DMG
bun run release:check    # everything below, with a pass/fail table
bun run version:bump 0.2.0
```

`dmg:build` is `app:build --dmg` and takes the heavy lock itself. Tauri's bundler makes
`target/self-contained/release/bundle/dmg/KivoBot_<version>_aarch64.dmg` with the app and an
Applications link. It runs with `CI=true`, so the bundler skips the Finder script that lays
out the window; that script needs Automation permission, and a build must not ask for it.
Then `src/dmg.ts` adds `dmg/Read me first.txt` (the "Open Anyway" steps and why) with hdiutil
and packs the image as ULMO (LZMA).

There is no paid Apple account, so there is no Developer ID signature and no notarisation.
The first open needs "Open Anyway" in System Settings, once. The read-me in the DMG says how.

`release:check` (in `scripts/release/`) builds and checks only. It never notarises, tags,
uploads or publishes. In order:

1. Every version matches: tauri.conf.json, each package.json, both Cargo.toml files, the
   two lock files, and a `## <version>` heading in CHANGELOG.md.
2. `bun run check`, then `bun run e2e`.
3. `bun run dmg:build`.
4. The DMG passes `hdiutil verify`. Opened read-only, it holds the app, the Applications link
   and the read-me, and nothing else besides the volume icon. The whole volume is scanned
   for step 8. The app is copied out to a temp folder and the DMG is detached.
5. The copy and the built app pass `codesign --verify --deep --strict`, are signed ad hoc and
   name no identity. Gatekeeper's answer is shown for information: it refuses the app.
6. Info.plist and the DMG name carry the version.
7. `app:smoke` runs on the copy, on ports 47660 to 47662 (`--port` changes the first).
8. No file in the DMG or in the copied app must not ship: `.env`, keys and certificates, the
   update private key, `.kivobot-dev` and other dev folders, KivoBot data, logs, test files,
   or the builder's home path. The top of the DMG may hold only the app, the Applications
   link, the read-me, `.VolumeIcon.icns`, `.background` and `.fseventsd`.
9. Third-party licences: the npm packages the daemon and web app use at run time, the Rust
   crates in the window, and Bun. Anything that is not an open-source licence fails, unless
   `LICENCE_EXCEPTIONS` in `licences.ts` lists that name and version with a reason. Those get
   their own row, marked `info`: the owner must decide before a public release. The list is
   written to `.artifacts/release/<version>/third-party-licences.md`. Licence notices do not
   ship in the app yet, and JavaScriptCore inside Bun (LGPL-2.1, statically linked) needs one
   before a public release; the table says so in an `info` row.
10. The app and the DMG are within `BUDGET_MB` in `check.ts`.

The table and every step's log go to `.artifacts/release/<version>/`. A step skipped with
`--skip <name>` makes the result "INCOMPLETE", which exits 1, like a failure.

`version:bump <x.y.z>` writes the version into all the files in step 1 and renames the
Unreleased part of CHANGELOG.md to that version and today's date. The same version again
only puts stray files back in line; a lower one is refused.

## The development app

```sh
bun run desktop:build
open apps/desktop/src-tauri/target/release/bundle/macos/KivoBot.app
```

`desktop:build` takes the heavy lock itself. Do not wrap it. It builds the web app
(`apps/web/dist`, which the daemon serves), then the app. The app is unsigned and built for
Apple silicon only. The first build takes about a minute; later ones about 20 s.

`bun run desktop:dev` runs a debug build instead.

Rust comes from rustup in `~/.cargo`, installed for this user only, with no change to shell
profiles. The scripts put `~/.cargo/bin` on PATH for the Tauri CLI.

## What it does

- On open it runs `Contents/MacOS/kivobotd --reuse` when the app has one (self-contained),
  else `bun run apps/daemon/src/main.ts --reuse` in the repository, with `KIVOBOT_OPEN=0`. It
  reads the "Open <url>" line and loads that address in the window. The compiled daemon runs
  in the home folder, without the variables listed in the security notes.
- If a daemon already holds the data folder, `--reuse` asks it for a fresh launch link
  (`POST /auth/launch-link`, guarded by a secret in `<data>/kivobotd.json`, mode 0600). The
  app shows that daemon and never stops it.
- On Quit (⌘Q) it stops only the daemon it started: SIGTERM to the pid, then SIGKILL to the
  process group after 15 s. The daemon stops its engines on SIGTERM (0.6 to 0.8 s measured
  with a Claude Code run active). Quit during start waits for the start, so no daemon is left.
- If the daemon it started stops while the app is open, the window shows the starting page
  with what happened and Try again. Try again while the daemon still runs only reloads it.
- Links that would open a new window (target=_blank, `window.open`, app sign-in) open in the
  default browser: http, https, and mailto only. Other sites in the same window go there too.
- Closing the window hides it. Click the Dock icon to bring it back.
- The menu bar has KivoBot (About, Settings ⌘,, Quit), Edit, View (Reload, zoom), and Window.
  The app remembers the window's size and place.
- Notifications and the Dock badge come from the web app's notify seam
  (`apps/web/src/features/notify`). `apps/web/src/features/desktop` swaps in the native ones.

## Updates and start at login

Both are in the Mac app only. In a browser tab, Settings does not show them.

### Updates

Settings → About has "Check for updates" and "Automatic updates". The app uses Tauri's
updater: it reads a `latest.json` feed at the update address, downloads the newer bundle,
checks its signature against the public key in `tauri.conf.json`, swaps the app in place, and
runs the new version after Restart (or at the next start). The signature must also name the
version the feed names (`requireSignedVersion`), so a feed cannot pass off an old bundle as new.

There is no update address yet (`plugins.updater.endpoints` is empty), so both controls are
off and say so. To turn updates on once releases are hosted, put the https address of
`latest.json` in `plugins.updater.endpoints`. The app refuses any address that is not https,
except plain http to 127.0.0.1 or localhost, which only the local test uses.

Automatic updates (off by default) checks a minute after the app opens and every six hours,
and installs what it finds. It never restarts the app by itself; the new version runs from
the next start, or at once with Restart now. The choice is saved in
`~/Library/Application Support/<bundle identifier>/updates.json`.

An app that macOS runs from a translocated copy (opened straight from Downloads or the disk
image) cannot update itself; Settings says to move it to Applications.

### The update key

| Command                                     | What it does                                              |
| ------------------------------------------- | --------------------------------------------------------- |
| `bun run update:key`                        | Makes the signing key pair once, in `~/.kivobot-release/` |
| `bun run update:key --rotate`               | Retires that pair and makes a new one                     |
| `bun run update:feed --base-url https://…/` | Packs and signs a built app, and writes `latest.json`     |
| `bun run update:test`                       | The end-to-end test below                                 |

- The private key is `~/.kivobot-release/kivobot-updater.key`: folder mode 700, key mode 600.
  The public key is next to it (`.pub`) and in `tauri.conf.json`.
- The private key is encrypted with a random password. The password is in the macOS Keychain
  only, as a generic password: service `app.kivobot.release`, account `updater-key`. So a copy
  of the key file alone signs nothing. `update:key` writes the password to the Keychain
  through `security -i` on stdin, never as a command argument. `update:feed` reads it from the
  Keychain and hands it to the signer in `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, set for that one
  child process. No script prints the private key or the password.
- `update:key` never replaces a key that exists, because apps already out there trust only
  that key. `--rotate` is the way to start over on purpose: it moves the old pair to
  `~/.kivobot-release/retired-<date>/` (same modes), makes a new pair with a new password, and
  replaces the password in the Keychain. Put the new public key in `tauri.conf.json`
  afterwards. Apps built with the old public key take no update signed with the new key.
- **The key was rotated on 2026-11-24, before any release.** The first key had signed a test
  build, and it had no password. No app that trusts it was ever shipped. The old pair is in
  `~/.kivobot-release/retired-2026-11-24/`; nothing uses it, and it can be deleted.
- `.gitignore` leaves out `.kivobot-release/` and `*.key`. `release-key.test.ts` (part of
  `bun run check`) scans every file git tracks or would add for a private key, checks the
  folder and key modes (retired folders too), and checks that `tauri.conf.json` holds the
  public key of this Mac's key. `update:feed` refuses an app that holds a private key.
  `filesWithPrivateKey(<folder>)` in `src/release-key.ts` does the same scan for any folder,
  such as a release check of the app bundle.
- If the private key or its password is lost, no update can reach the apps that trust it.
  Keep a copy of the folder somewhere safe and offline, and a copy of the password with it
  (Keychain Access → login → `app.kivobot.release`).

`update:feed` reads the version from the app's `Info.plist`, packs the app as
`KivoBot_<version>_aarch64.app.tar.gz`, signs it, and writes `latest.json` into
`.kivobot-build/update-feed/` (or `--out`). It uploads nothing.

Before it signs, `update:feed` asks the app what it is: `Contents/MacOS/kivobot
--kivobot-updater-config` prints the identifier and the updater config that are compiled in,
and exits without a window or a daemon. `update:feed` refuses the app when:

- its identifier is not `app.kivobot.desktop` (a test build);
- an update address in its config is not https;
- its config sets `dangerousInsecureTransportProtocol` or another `dangerous…` switch;
- its config does not set `requireSignedVersion`;
- it trusts another public key than the one that pairs with the signing key;
- it does not answer (a build from before this check).

So a test build never gets a signature from the real key.

### Start at login

Settings → General → This Mac → "Start at login" (off by default) uses Tauri's autostart
plugin. On writes `~/Library/LaunchAgents/<bundle identifier>.plist`, which runs the app with
`--kivobot-login` at the next login; the app then opens hidden in the Dock with the daemon
running, and the Dock icon shows the window. Off deletes that file. The file is the only
record. The switch is on only when the file is there and runs this copy of the app. A
translocated copy, or one in a temporary folder, cannot turn it on.

Each time the app opens, it compares the program the LaunchAgent runs with its own path:

| The LaunchAgent runs    | This copy is                     | What the app does    |
| ----------------------- | -------------------------------- | -------------------- |
| this copy               | anywhere                         | nothing              |
| another path            | in a lasting place               | writes it for itself |
| a path where nothing is | translocated or in a temp folder | removes it           |
| an installed copy       | translocated or in a temp folder | nothing              |

So after the app is moved, login does not start whatever sits at the old path. A development
binary outside an app bundle never touches the file.

### The end-to-end test

`bun run update:test` never uses the real key or `~/.kivobot-release/`. It makes two throwaway
key pairs, each with a random password, in a new temp folder, and deletes the folder at the
end. It builds two test apps (0.57.0 and 0.57.1) with `app:build --config … --target-dir
src-tauri/target/update-test`, using the test identifier `app.kivobot.desktop.t57test`, the
address `http://127.0.0.1:47670/latest.json`, and the first throwaway public key. The test
apps have their own Cargo folder, so the normal app in `target/self-contained` is not
replaced. The test serves the feed from its own process on 127.0.0.1 and runs the apps with a
scratch data folder in `.kivobot-dev/t57/` on port 47671:

- `update:feed` refuses the test build, and the throwaway key signs nothing without its
  password;
- the older app finds the newer one, downloads it, checks the signature, installs it,
  relaunches, and the relaunched app is 0.57.1 and finds no update;
- a bundle changed after signing, a feed that names another version, and a bundle signed with
  another key are each refused, and the app stays as it was;
- start at login on writes the test LaunchAgent (label `app.kivobot.desktop.t57test`), its
  command opens the app with no window on screen and the daemon running, and off removes it;
- a LaunchAgent that names another path is left alone or removed by a copy in a temp folder,
  and written again by the app in its lasting place.

It stops the feed and everything it started, removes the test LaunchAgent, checks that the
normal app and `~/.kivobot-release/` are as they were, and writes the evidence to
`.artifacts/t57/update-e2e.log`. The first run compiles the app again in the test Cargo
folder, which takes a few minutes; `rm -rf apps/desktop/src-tauri/target/update-test` frees
the space.

## Where things are found

| What     | Order                                                                      |
| -------- | -------------------------------------------------------------------------- |
| Daemon   | Self-contained: `kivobotd` next to the app's executable. Development: repo |
| Bun      | Development app only: PATH, `~/.bun/bin/bun`, `/opt/homebrew/bin/bun`      |
| The repo | Development app only: `KIVOBOT_REPO`, else the path baked in at build time |
| PATH     | the login shell's PATH, the app's own, then the usual folders              |
| Data     | the real data folder, unless `KIVOBOT_DATA_DIR` is set                     |

## Settings for tests

These pass through to the daemon or change the app. Use `open --env NAME=value` to set them.

- `KIVOBOT_DATA_DIR`, `KIVOBOT_PORT`, `KIVOBOT_DEV`, `KIVOBOT_ENGINES`: the daemon's own.
- `KIVOBOT_DESKTOP_SELFTEST=1`: once the page is up, send a pretend "needs you" notification
  and set the badge to 1, through the same path a real one takes. The result goes to stdout.
- `KIVOBOT_DESKTOP_THEME=light|dark`: force the window's look.
- `KIVOBOT_DESKTOP_OPEN_DRY_RUN=1`: log links instead of opening the browser. The self-test
  sends two: a sign-in through a blank tab, and a target=_blank link.

These three work only in a build with a test identifier. The real app
(`app.kivobot.desktop`) ignores them:

- `KIVOBOT_UPDATE_SELFTEST=1`: check for an update, install it and relaunch at once.
- `KIVOBOT_UPDATE_LOG=<file>`: also append each update and login step to that file.
- `KIVOBOT_LOGIN_SELFTEST=on|off|status`: turn start at login on or off through the switch's
  code, or report it.

When a test build relaunches after an update, it passes on only these variables:
`KIVOBOT_DATA_DIR`, `KIVOBOT_WORKSPACE_DIR`, `KIVOBOT_PORT`, `KIVOBOT_DEV`, `KIVOBOT_ENGINES`,
`KIVOBOT_DESKTOP_THEME`, `KIVOBOT_DESKTOP_OPEN_DRY_RUN`, `KIVOBOT_UPDATE_SELFTEST`,
`KIVOBOT_UPDATE_LOG`. The real app passes on none: the relaunched app starts with what macOS
gives it and its own arguments.

## Files

- `src-tauri/`: the app. `tauri.app.conf.json` adds the daemon and its files for `app:build`.
  `launcher/` holds the parts that need no window (finding the daemon, Bun and the repo,
  reading the launch line, starting and stopping the daemon), with their tests:
  `cargo test --manifest-path apps/desktop/src-tauri/Cargo.toml --workspace`.
- `ui/`: the page the window shows while the daemon starts, and its errors.
- `icon/`: the icon drawing. `bun run apps/desktop/src/icon.ts` renders it and remakes
  `src-tauri/icons`.
- `src/`: the build (`build.ts`, `app-build.ts`), smoke (`app-smoke.ts`), dev, and icon scripts.
  T57 added the update key (`update-key.ts`, `release-key.ts`, `keygen-child.ts`), the feed
  (`update-feed.ts`),
  the end-to-end test (`update-e2e.ts`), and the Settings screenshots (`t57-shots.ts`).
  `src-tauri/src/updates.rs` and `login.rs` are the updater and start at login.

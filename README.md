<img src="assets/icon.svg" width="64" height="64" alt="KivoBot icon">

# KivoBot

KivoBot runs a local team of AI bots on your computer. Each bot uses an agent program you already have: Claude Code, Codex, or OpenCode with its free models. Each bot has its own chat, memory, routines, and working folder. Bots ask before they change things, and they can ask each other for help.

KivoBot is local-first. A small Bun server (`kivobotd`) runs on your computer, and you connect to it from the web app, the Tauri desktop app, or the React Native mobile companion app. Nothing runs in a KivoBot cloud, and there is no cloud relay.

## Platform support

| Platform              | Target                                          | Current status                                                                                                         |
| --------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| macOS (Apple silicon) | Web app, `kivobotd`, Tauri `.dmg` desktop app   | Built and tested on macOS                                                                                              |
| Linux (x64, arm64)    | Web app, `kivobotd`, Tauri `.deb` and AppImage  | Code and CI workflows ready; unit-tested on macOS, not yet run on a real Linux host                                    |
| Windows (x64)         | Web app, `kivobotd`, Tauri NSIS and MSI         | Code and CI workflows ready; unit-tested on macOS, not yet run on a real Windows host                                  |
| Android               | Expo React Native companion app (`apps/mobile`) | Pairing, auth, and storage tested against `kivobotd`; Android APK build configured in CI, not yet tested on a device   |
| iOS                   | Expo React Native companion app (`apps/mobile`) | Pairing, auth, and storage tested against `kivobotd`; iOS simulator build configured in CI, not yet tested on a device |

See [docs/platforms.md](docs/platforms.md) for the full OS comparison and known gaps, and [docs/plans/v2-cross-platform.md](docs/plans/v2-cross-platform.md) for the cross-platform roadmap.

## Requirements

- [Bun](https://bun.sh) 1.3 or later.
- At least one agent program, installed and signed in:

  | Engine      | Install                                           | Sign in                                                            |
  | ----------- | ------------------------------------------------- | ------------------------------------------------------------------ |
  | Claude Code | `curl -fsSL https://claude.ai/install.sh \| bash` | `claude auth login`                                                |
  | Codex       | `npm install -g @openai/codex`                    | `codex login`                                                      |
  | OpenCode 1  | `npm install -g opencode-ai@1`                    | Free models need no sign-in. `opencode auth login` adds a provider |

Optional, depending on what you build:

- **Desktop apps (Tauri):** Rust stable, plus OS packages listed below.
- **Mobile app (Android):** Node 22+, JDK 17, and Android SDK (`ANDROID_HOME`).
- **Mobile app (iOS):** macOS with Xcode and CocoaPods, or GitHub Actions (`macos-latest`) / Expo EAS Build.

## Quick start (web and daemon)

Works on macOS, Linux, and Windows:

```sh
git clone https://github.com/shellcat-com/kivobot-app.git
cd kivobot-app
bun install --frozen-lockfile
bun run dev
```

`bun run dev` starts `kivobotd` and the React web app, then opens your browser. On first run, KivoBot asks for your name and picks the best ready engine for your first bot, Kivo.

To run the built web app directly from the daemon:

```sh
bun run build
bun run start
```

The server prints a local URL with a one-time key, such as `http://127.0.0.1:47100/#k=...`. Open it once. The app trades the key for a session cookie, and the key stops working.

To try the three-bot demo team (Kivo, Researcher, and Scout) on an empty data folder, see [docs/demo.md](docs/demo.md).

## Desktop apps (macOS, Linux, Windows)

The desktop shell lives in `apps/desktop` (Tauri 2 + Rust launcher + bundled `kivobotd` sidecar).

### macOS

```sh
bun run desktop:dev    # local dev window
bun run app:build      # self-contained .app bundle
bun run dmg:build      # .dmg installer
```

macOS also includes native integrations for Mail, Notes, Calendar (EventKit), Reminders, Contacts, Messages, and window snapshots. These features are automatically hidden on Linux and Windows.

### Linux

Install Tauri and Secret Service system dependencies (Ubuntu / Debian):

```sh
sudo apt-get update && sudo apt-get install -y \
  libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev patchelf \
  libsecret-tools build-essential curl git
```

Build the self-contained `.deb` and AppImage:

```sh
bun run apps/desktop/src/platform-build.ts            # build installers
bun run apps/desktop/src/platform-build.ts --dry-run  # print steps without building
```

`libsecret-tools` provides `secret-tool` so KivoBot can save app sign-ins and provider values in the desktop Secret Service keyring.

### Windows

Requires Rust stable, MSVC build tools, and WebView2. Run in PowerShell or a terminal:

```sh
bun run apps/desktop/src/platform-build.ts            # build NSIS and MSI installers
bun run apps/desktop/src/platform-build.ts --dry-run  # print steps without building
```

App sign-ins and provider values use Windows Credential Manager (`PasswordVault`).

### GitHub Actions desktop builds

- `.github/workflows/ci.yml` runs `bun run check` on Linux and `cargo check` / `cargo test` on Linux, Windows, and macOS.
- `.github/workflows/desktop-builds.yml` builds installers for Linux x64 (`.deb`, AppImage), Windows x64 (NSIS, MSI), and macOS arm64 (`.dmg`) on manual dispatch or `v*` tags.

## Mobile companion app (iOS and Android)

The companion app lives in [apps/mobile](apps/mobile/README.md). It is built with Expo (CNG + custom dev client), `expo-router`, and the shared `@kivobot/client` and `@kivobot/contracts` packages.

### How mobile connects

1. Turn on **Settings -> Phone** in KivoBot on your Mac, Linux, or Windows computer.
2. Scan the QR code (or type the host, port, 8-digit pairing code, and TLS certificate fingerprint) in the mobile app.
3. The daemon issues a per-device bearer token stored in iOS Keychain or Android Keystore (`expo-secure-store`).
4. Connections stay on your local network by default and verify the daemon's self-signed P-256 certificate fingerprint.
5. For away-from-home access without a cloud relay, start `kivobotd` with `KIVOBOT_PHONE_ALLOW_VPN=1` on a Tailscale or WireGuard machine and enter its Tailscale IP (`100.64.0.0/10`) or `.ts.net` name in mobile Settings.

### Running and building mobile

```sh
# Android (runs natively on Linux, macOS, or Windows with Android SDK + JDK 17)
cd apps/mobile
bun install
npx expo run:android

# iOS (requires macOS with Xcode)
cd apps/mobile
bun install
npx expo run:ios
```

From Linux, develop shared logic and UI on Android, then build iOS through `.github/workflows/mobile-builds.yml` (`macos-latest`), Expo EAS Build (`npx eas build --platform ios`), or a Mac.

## Check your machine

```sh
bun run doctor
```

Prints your OS, Bun version, each engine's path, version, and sign-in state, the data folder, SQLite integrity, and available memory. It prints no email, account ID, token, or username.

## How sign-in and credentials work

KivoBot never handles your engine logins. It starts each engine's own program, and that program uses the sign-in you already have.

- To sign in, open **Settings -> Providers** and press **Open sign-in**. KivoBot runs the engine's own sign-in command in an in-app terminal. It does not read, log, or store what passes through that terminal.
- KivoBot never reads `~/.claude`, `~/.codex`, `~/.local/share/opencode`, or your provider credentials.
- API-key variables such as `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` are removed before an engine starts, so a stray key cannot change how you are billed.
- Connected app tokens are stored in your OS secret store (macOS Keychain, Linux Secret Service via `secret-tool`, or Windows Credential Manager).

## Privacy and billing labels

Every engine and model shows one of these labels:

| Label                                                 | Meaning                                                   |
| ----------------------------------------------------- | --------------------------------------------------------- |
| Uses your plan limits                                 | Turns count against your Claude or ChatGPT plan           |
| Billed per token to your API key                      | Turns cost money on your API key                          |
| Free model. The provider may keep or train on prompts | OpenCode's free models. Use them for work you would share |
| Runs on this computer. Nothing leaves it              | A local model                                             |
| Check the provider for pricing                        | KivoBot does not know                                     |

What you write goes straight from the engine to its provider. KivoBot keeps chats, memory, and settings in one local SQLite file. Logs record event types and timings, not chat text, unless you turn on debug logging.

## Where your data lives

| System  | Chats, settings, memory, logs                                    | Bot working folders                 |
| ------- | ---------------------------------------------------------------- | ----------------------------------- |
| macOS   | `~/Library/Application Support/KivoBot/` (`kivobot.db`, `logs/`) | `~/KivoBot/<bot name>/`             |
| Linux   | `$XDG_DATA_HOME/kivobot/` or `~/.local/share/kivobot/`           | `~/KivoBot/<bot name>/`             |
| Windows | `%APPDATA%\KivoBot\`                                             | `%USERPROFILE%\KivoBot\<bot name>\` |

`bun run dev` stores development data in `.kivobot-dev/` inside the repository.

### Remove KivoBot's data

Stop KivoBot first (press Ctrl+C where it runs), then delete your system's data folder from the table above. Your bots' working folders in `~/KivoBot/` hold files the bots created for you and are left untouched unless you delete them yourself. Removing KivoBot never touches your engines or their logins.

## Project layout

- `apps/daemon` `kivobotd`, the local Bun server and RPC/WebSocket API
- `apps/web` React web app
- `apps/desktop` Tauri desktop shell (macOS, Linux, Windows)
- `apps/mobile` Expo React Native companion app (iOS, Android)
- `packages/core` pure domain logic (runs, prompts, approvals, groups, routines)
- `packages/contracts` shared Zod schemas and RPC types
- `packages/client` shared WebSocket, RPC, Zustand store, and hooks for web and mobile
- `packages/engine-*` adapters for Claude Code, Codex, OpenCode, and shared engine helpers
- `packages/app-*` connected apps gateway and macOS native app providers
- `packages/ui` shared UI component library

## For developers

| Command                    | What it does                                                                                  |
| -------------------------- | --------------------------------------------------------------------------------------------- |
| `bun run check`            | Typecheck (`tsc`), lint (`biome`), and unit/integration tests (`bun test`)                    |
| `bun run e2e`              | Playwright browser tests with the mock engine. See [tests/e2e/README.md](tests/e2e/README.md) |
| `bun run doctor`           | System, engine, and database health check                                                     |
| `bun test apps/mobile/src` | Mobile pairing, auth, and storage tests                                                       |

Key docs:

- [DESIGN.md](DESIGN.md) visual spec and voice rules
- [docs/platforms.md](docs/platforms.md) OS behavior matrix and known gaps
- [docs/plans/v2-cross-platform.md](docs/plans/v2-cross-platform.md) v2 cross-platform plan and status
- [apps/mobile/README.md](apps/mobile/README.md) mobile pairing and build guide
- [docs/adr/](docs/adr/) architecture decisions

## License

MIT. See [LICENSE](LICENSE).

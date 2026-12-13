# KivoBot v2 plan: Linux, Windows, and mobile

This plan covers the next phase after v1 (macOS web + Tauri desktop, M1 to M4). Milestone reports are in `docs/plans/`.

See [docs/platforms.md](../platforms.md) for the current OS matrix and known gaps.

## Goals

1. Move primary development to Linux and make KivoBot build and run cleanly on Linux desktop.
2. Build and verify Windows, Linux, and macOS desktop installers through GitHub Actions CI.
3. Ship a React Native (iOS and Android) companion app in `apps/mobile` that pairs securely with a local `kivobotd` over LAN Wi-Fi or optional Tailscale/WireGuard, with zero cloud relay.

## Linux machine setup

Run these steps once on the Linux machine after cloning `main`:

```sh
git clone https://github.com/shellcat-com/kivobot-app.git
cd kivobot-app

# System packages for Tauri desktop builds and Secret Service (Ubuntu / Debian)
sudo apt-get update
sudo apt-get install -y \
  libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev patchelf \
  libsecret-tools build-essential curl git

# Install Bun (1.3.x) and Rust stable if not present
curl -fsSL https://bun.sh/install | bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

# Install workspace dependencies and Chromium for Playwright e2e
bun install --frozen-lockfile
bunx playwright install chromium

# Verify the checkout
bun run doctor
bun run check
bun run e2e
```

### Workflow skill packs (Linux)

Keep KivoBot's three repo-specific skills in `.agents/skills/` (`code-structure`, `evidence-driven-testing`, `unslop`) and install the two global workflow skill packs on Linux:

```sh
# 1. Addy Osmani's agent-skills (Spec -> Plan -> Build -> Test -> Review -> Ship)
npx skills add addyosmani/agent-skills

# 2. pstack (execution validation and core engineering discipline)
# Install via Cursor plugins (`cursor/plugins/pstack`) or your agent's skills CLI
```

Optional: if you want to keep signing Tauri auto-updates with the same key generated on macOS, copy `~/.kivobot-release/kivobot-updater.key` and `.pub` securely (mode `0600`, never commit to git).

---

## Implementation status

| Phase | Code status | Runtime verification |
|---|---|---|
| Phase 1: Cross-platform secret store (#11), autostart/updater gating (#12), file reveal, Linux scripts | Implemented on `main` | Unit-tested on macOS; untested on real Linux/Windows hosts |
| Phase 2: GitHub Actions CI (`ci.yml`, `desktop-builds.yml`, `mobile-builds.yml`) | Implemented on `main` | Runs automatically on GitHub push/dispatch |
| Phase 3: Shared `@kivobot/client` (`packages/client`) | Implemented on `main` | Tested with `bun run check` |
| Phase 4: Daemon native Bearer auth + VPN opt-in & Expo app (`apps/mobile`) | Implemented on `main` | Pairing/auth/storage tested against real daemon; Android/iOS native builds not yet run on device |

---

## Phase 1: Linux native bring-up and cross-platform fixes

Close the untested paths and known gaps from [docs/platforms.md](../platforms.md):

1. **Green test suite on Linux**: Run `bun run check`, `bun run e2e`, and `bun run doctor`. Fix any path, shell, or process-handling issues found on real Linux.
2. **Cross-platform app secret store (gap #11)**: Replace the macOS-only `keychainSecretStore` in `apps/daemon/src/rpc/apps.ts` with a store backed by `@kivobot/engine-kit/platform` (Keychain on macOS, Secret Service via `secret-tool` on Linux, Credential Manager on Windows).
3. **Cross-platform autostart and updater gating (gap #12)**: Gate macOS LaunchAgent logic in `apps/desktop/src-tauri/src/login.rs` and `updates.rs` with `#[cfg(target_os = "macos")]`. Add Linux `.desktop` autostart and Windows registry/startup support (or hide unsupported settings rows by OS until implemented).
4. **Linux desktop build**: Compile and run `bun run apps/desktop/src/platform-build.ts` on Linux. Verify `.deb` and AppImage startup, daemon bundling, notifications (`notify-send` and Tauri), `xdg-open`, and `/proc/pressure/memory`.
5. **Cross-platform UI copy and file reveal**: Replace hardcoded `"this Mac"` copy with OS-aware labels (`"this computer"` or detected OS name). Show Reveal in file manager on Linux and Windows (the daemon route already supports both).

## Phase 2: GitHub Actions CI for desktop installers

1. Move and expand `apps/desktop/ci/platform-builds.yml` into `.github/workflows/`:
   - **Checks workflow** (on push and PR): `bun run check` on `ubuntu-latest` (and optionally `windows-latest` / `macos-latest`).
   - **Desktop builds workflow** (manual dispatch and release tags): build and upload installers for `ubuntu-22.04` (`.deb`, AppImage), `windows-latest` (NSIS, MSI), and `macos-latest` (`.dmg`).
2. Fix any Windows Rust (`cfg(windows)` in `launcher/src/platform.rs`), `.cmd` engine spawn, or bundling issues revealed by `windows-latest` CI.

## Phase 3: Shared `@kivobot/client` package

Prepare the codebase so web and mobile share one protocol and state engine:

1. Create `packages/client` (`@kivobot/client`) from `apps/web/src/client/`, `apps/web/src/state/`, and `apps/web/src/hooks/`.
2. Isolate browser-only APIs (`window`, `document.cookie`, `location`, `localStorage`) behind tiny injected adapters so `@kivobot/client` runs identically in browsers and React Native.
3. Point `apps/web` at `@kivobot/client` and verify `bun run check` and `bun run e2e` stay green.

## Phase 4: React Native companion app (`apps/mobile`)

### Architecture

- **Framework**: Expo (Continuous Native Generation + custom dev client) with `expo-router`, inside `apps/mobile`.
- **Shared logic**: Imports `@kivobot/contracts` and `@kivobot/client`.
- **Connection model**: Local-first companion to a running desktop `kivobotd`.
  - Pairs over LAN Wi-Fi by scanning the QR code (or entering the 8-digit code) from Settings -> Phone (T54).
  - Supports an optional Tailscale or WireGuard host address so the same paired phone works away from home without a cloud relay.
  - Stores the paired device token in `expo-secure-store` (iOS Keychain / Android Keystore) and uses bearer/cookie auth accepted by `kivobotd`.
  - Uses **native TLS certificate fingerprint pinning** against the daemon's self-signed P-256 certificate fingerprint (removing browser certificate warnings and Safari WebSocket drops).
- **Daemon adjustments**: Confirm `apps/daemon/src/phone/` accepts native mobile WebSocket/HTTP auth cleanly (token header in addition to cookie) and allows Tailscale CGNAT (`100.64.0.0/10`) / WireGuard private addresses when the user opts in.

### Core mobile screens (v1 mobile)

1. Pairing screen (QR scanner + manual host/code entry + fingerprint confirmation).
2. Bot roster with live status, unread badges, and Needs You indicators.
3. Chat view with streaming replies, markdown/code blocks, approval cards, and question cards.
4. Connection status and settings (switch host, revoke/unpair, theme).

### Building Android and iOS from Linux

- **Android**: Build and test locally on Linux with Android SDK + Gradle (`npx expo run:android`, emulator, or USB device).
- **iOS**: Apple requires Xcode on macOS to compile and sign `.ipa` builds. Develop shared UI/logic on Linux + Android, then build iOS through GitHub Actions (`macos-latest`) or Expo EAS Build (with a Mac as optional local Xcode fallback).

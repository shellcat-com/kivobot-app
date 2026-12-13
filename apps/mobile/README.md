# KivoBot Mobile (iOS and Android)

Local-first React Native companion app built with Expo (CNG + custom dev client), `expo-router`, and the shared `@kivobot/client` and `@kivobot/contracts` packages.

## How it connects

1. Turn on **Settings -> Phone** in KivoBot on your Linux, macOS, or Windows computer.
2. Scan the QR code (or enter the host, port, 8-digit pairing code, and certificate fingerprint) in the mobile app.
3. The daemon issues a per-device bearer token (`POST /phone/pair` with `client: "native"`), stored in iOS Keychain / Android Keystore via `expo-secure-store`.
4. For away-from-home access without a cloud relay, start `kivobotd` with `KIVOBOT_PHONE_ALLOW_VPN=1` on a Tailscale or WireGuard machine and enter the machine's Tailscale IP or `.ts.net` name in mobile Settings.

## Running on Linux (Android)

```sh
cd apps/mobile
bun install
npx expo run:android
```

Requires JDK 17 and Android SDK (`ANDROID_HOME`).

## Building iOS

Apple requires Xcode on macOS to compile and sign `.ipa` builds. Develop shared logic and UI on Linux + Android, then build iOS through:

- GitHub Actions (`macos-latest`, see `.github/workflows/mobile-builds.yml`),
- Expo EAS Build (`npx eas build --platform ios`), or
- A local macOS machine (`cd apps/mobile && npx expo run:ios`).

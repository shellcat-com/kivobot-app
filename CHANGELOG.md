# Changelog

What changed in each version of KivoBot. `bun run version:bump <x.y.z>` gives the Unreleased
part a version and a date. Nothing here has been published.

## Unreleased

## 0.1.0 (2026-11-24)

The first build that installs from a DMG. Not published.

### The app

- A Mac app that runs on its own: the daemon is compiled into it, with no repository or Bun
  needed. Apple silicon, macOS 13 or later.
- A DMG with an Applications shortcut and a read-me. The app is signed ad hoc and not
  notarised, so the first open needs "Open Anyway" in System Settings once.
- Its own window, Dock badge and native notifications.

### Bots and chat

- Bots on Claude Code, Codex, OpenCode and eight more agent programs, plus custom agents.
- Chat with live answers, tool activity and approval cards. Read only, Ask first, Auto edit,
  and Full auto (off until you allow it in Settings).
- Bots that ask each other, group chats with a lead bot, memory, schedules, skills,
  workflows, helpers on other models, and ten ready-made bots.
- Search across every chat, history per bot, attachments and snapshots.
- Undo a run's file changes, and spending limits.

### Apps

- Notes, Reminders, Calendar, Contacts, Mail and Messages on this Mac.
- Online apps through the apps gateway, and "Find more apps" from the MCP registry.
- A browser per bot with a Screen tab and Take over, behind site approval cards.

### Settings

- Providers, Appearance (six themes), Usage, Notifications, Keyboard shortcuts, Data and
  defaults for new bots.

### Release tools

- `bun run dmg:build`, `bun run release:check` and `bun run version:bump`.

# @kivobot/app-mac

The This Mac apps of master plan 4.17: Notes, Reminders, Calendar, Contacts, Mail, and Messages. Each app is one `AppProvider` for the apps gateway. The daemon registers them in `apps/daemon/src/server.ts`:

```ts
for (const provider of macProviders()) apps.registerProvider(provider);
```

## How a call runs

1. The provider checks the bot's input against the tool's strict schema. Unknown fields, missing fields, and bad dates are refused before any script runs.
2. It runs `osascript -l JavaScript -` and writes the whole script to its standard input: `src/scripts/lib.js`, then one line `var KIVO_INPUT_JSON = "...";`, then the tool's script file. The input line is the input as JSON, made into one string literal with `JSON.stringify`, so a bot's values are data and never code. The command line holds no input, so another program that lists processes cannot see it.
3. `lib.js` parses the input, calls the tool's `main(input)`, and prints one JSON object: `result`, `problem`, or `failure`.
4. The provider checks the result against the tool's output schema and returns it as text and as `structuredContent`.

A call stops after 20 seconds, or 60 seconds for Mail and Calendar, which can be slow with a large mailbox or calendar. Search mail reads each mailbox in bulk and matches the query itself, because Mail's own filter (`whose`) took 47 seconds on a 5,000-message inbox. It searches the inboxes first, then the other mailboxes, then On My Mac, each from the newest message and up to 200 matches per mailbox. It then sorts all matches newest first, keeps a message found in two mailboxes once (Gmail's All Mail), and stops after 15 seconds. When a mailbox had more than 200 matches, the time ran out, or a mailbox could not be read, it returns `complete: false` with a `note` that says what it did not search. Read mail uses Mail's text, or else decodes the raw message itself (plain text part, or HTML as text), with a `note` when there is no text. `status()` waits up to 60 seconds, because it runs when the user presses Connect, which is when macOS shows its prompt.

osascript runs in its own process group. At the time limit, on an abort, and after every run, KivoBot sends SIGTERM and then SIGKILL to the whole group, so a child that a script started cannot keep a call waiting. A child that starts its own group, as `NSTask` does, is out of reach. No tool script starts a child.

## Calendar and Reminders through KivoBot Calendar helper (T44)

Calendar and Reminders go through a small Swift program, `eventkit/main.swift`, that uses EventKit. It lists repeating events one by one and stays quick with large calendars. The daemon wires it in with `macProviders({ eventKit: { dataDir } })`.

- **Build.** On the first Connect, or with `bun run build:eventkit`, KivoBot builds it with the swiftc of the installed Xcode into `<data>/bin/kivobot-eventkit`. The Info.plist with the usage text goes into the binary (`-sectcreate __TEXT __info_plist`), and the binary is signed ad hoc (`codesign -s -`). No Apple account. `<data>/bin` is mode 0700 and the binary 0700. A stamp file holds a hash of the source and the sha256 of the binary. A new source builds the helper again, and a rebuilt helper has a new signature, so macOS may ask for access again. Before each start KivoBot checks the binary against the stamp. A binary that changed is built again, and if that fails, the app uses AppleScript. KivoBot finds swiftc by its files after `xcode-select -p`. It never runs `/usr/bin/swiftc` or `xcrun`, which open the "install developer tools" dialog on a Mac without Xcode.
- **Calls.** One process per call: one JSON request on standard input, `{"op", "input"}`, with dates as milliseconds, and one reply: `result`, `problem`, `denied`, or `failure`. A call stops after 15 seconds, and the output is capped at 2 MB. The tools keep the AppleScript names and "always ask" rules.
- **Permission.** The helper starts a copy of itself that macOS treats as responsible for itself, so macOS asks about KivoBot Calendar helper, not Terminal or KivoBot.app. Connect asks macOS (`request_access`, up to 60 seconds for the prompt). The first tool call of a daemon run reads the access and asks only if macOS has not asked yet. When access is refused, Connect fails with one sentence, a tool call fails with the steps, and `access().denied` makes the app's details show a button that opens Privacy & Security at Calendars or Reminders (`POST /apps/:appId/privacy-settings`).
- **One repeat or every repeat.** List events gives `repeats` and each repeat's own start. Change and Delete an event take that start as `occurrence` and a `span`: `"this"` (the default) for that one repeat, or `"all"` for every repeat. The helper finds the repeat on that day. With `"all"`, a new start or end moves every repeat by the same amount. Through AppleScript, Calendar's scripting reaches only the whole series, so span `"this"` on a repeating event is refused with words that tell the bot to ask the user. The approval card names the event's real title from a read-only lookup (`describe_event`, or `calendar/describe_event.js` through AppleScript) and says "only this one on <date>" or "every repeat". Without access, or when the lookup fails, it names the event by id.
- **Fallback.** Without Xcode, or when the build or the helper fails, the app uses AppleScript, and `access()` says why (`no_xcode` or `helper_failed`). The gateway puts `access` on the app's `AppInfo`, and the details show which path is in use. Connect tries the build again.
- **Tests.** `src/testing` has `fakeEventKit`. Under `bun test` the daemon's helper never builds or runs unless `KIVO_LIVE_MAC=1` is set. `eventkit/build.test.ts` builds the real helper once when Xcode is there, and runs it only with calls that never reach EventKit. The opt-in live check reads the access and lists calendar names only if macOS already gave it: `KIVO_LIVE_MAC=1 KIVO_LIVE_EVENTKIT=1 bun test packages/app-mac/src/eventkit/live.test.ts`.

## Tools

| App       | Tool                                | Effect                                                           |
| --------- | ----------------------------------- | ---------------------------------------------------------------- |
| Notes     | `search_notes`, `read_note`         | read                                                             |
| Notes     | `create_note`, `add_to_note`        | change                                                           |
| Notes     | `delete_note`                       | change, always asks                                              |
| Reminders | `list_reminders`                    | read                                                             |
| Reminders | `add_reminder`, `complete_reminder` | change                                                           |
| Reminders | `delete_reminder`                   | change, always asks                                              |
| Calendar  | `list_events`                       | read                                                             |
| Calendar  | `add_event`                         | change                                                           |
| Calendar  | `change_event`, `delete_event`      | change, always asks. One repeat, or every repeat with span `all` |
| Contacts  | `look_up_person`                    | read                                                             |
| Mail      | `search_mail`, `read_mail`          | read                                                             |
| Mail      | `draft_mail`                        | change                                                           |
| Mail      | `send_mail`                         | change, always asks                                              |
| Messages  | `send_message`                      | change, always asks                                              |

A tool that changes something starts at Ask first. A tool that always asks can never be set to Always allow: deleting a note or a reminder, changing or deleting an event, and sending mail or a message (master plan 4.17).

## Errors

| What happened                               | What the caller gets                                                                                             |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| The time limit                              | `AppGatewayError("timeout")`. A change adds: the change may still happen                                         |
| macOS refused (-1743, -1744, -10004)        | `AppGatewayError("refused")` that names the app macOS blamed, such as Terminal, and the place in System Settings |
| A missing item, a locked note, no such list | An error result with a plain message                                                                             |
| A result of the wrong shape                 | An error result                                                                                                  |

macOS charges the request to the app that started KivoBot. `responsibleApp()` finds it from the parent processes.

## Testing

- `src/testing` has `fakeRunner`. Every tool test uses it. No test talks to a real app.
- Under `bun test`, `defaultRunner()` never starts osascript unless `KIVO_LIVE_MAC=1` is set.
- `runner.test.ts` runs the real osascript with scripts that talk to no app, and compiles every script with `osacompile`.
- The live check reads only. It counts notes and lists today's events: `KIVO_LIVE_MAC=1 bun test packages/app-mac/src/live.test.ts`. macOS shows a prompt the first time.

## Limits

- Reminders and Calendar through AppleScript are basic and can be slow. Calendar does not expand repeating events. The helper has neither limit.
- The helper has no tool to list calendars or reminder lists yet, though it answers `list_calendars` and `list_reminder_lists`.
- Messages can only send. Reading its history needs Full Disk Access, which KivoBot does not ask for.

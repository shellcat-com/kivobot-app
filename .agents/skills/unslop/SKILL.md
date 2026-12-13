---
name: unslop
description: The writing rules for anything a person will read in KivoBot. Covers commit messages, docs, code comments, UI copy, and handoffs. Use before you commit or hand off text.
---

# Unslop

Write so that a tired person understands it the first time.

## Rules

1. Use plain words. "Use", not "leverage". "Start", not "initiate".
2. Keep sentences short. One idea in each.
3. Use the active voice. Say who does what.
4. Write headings in sentence case.
5. Do not use em dashes. Use a full stop or a comma.
6. Cut filler. If a sentence still works without a word, remove the word.
7. Cut hype. No "powerful", "seamless", "robust", "blazing", or "world-class".
8. Give the number or the name. "3 of 12 tests fail" tells the reader more than "some tests fail".
9. Say what is true now. Mark a guess as a guess.
10. A button says what it does: "Create bot", "Allow once", "Hand off". Never "OK" or "Submit".

## Examples

| Before | After |
|---|---|
| This commit leverages a robust new approach to significantly enhance startup performance. | Start the daemon before the web app. Startup drops from 4 s to 1 s. |
| It should be noted that the tests were run and appear to pass. | `bun run check` passes: 212 tests, 0 failures. |
| Seamlessly connect your favourite apps! | Connect an app. Your bots can then read it and change it. |
| An error occurred. | Could not save. The daemon is not running. |
| `// This function basically handles the processing of the queue` | `// Starts the next queued run when a slot is free.` |
| Various improvements and fixes. | Fix the roster jumping when a bot finishes. |
| Are you sure? OK, Cancel | Delete Scout? Its chat, memory, and routines are removed. Delete bot, Cancel |

## Where it applies

- Commit messages. The first line says what changed, as a command, in under 72 characters. Then say why, if it is not obvious.
- Docs and ADRs.
- Code comments. Say why, or state a rule the code cannot show. Do not retell the code.
- UI copy. Follow the voice section of `DESIGN.md` as well.
- The handoff.

## Last pass

Read the text once more. Ask of each sentence: is it true, is it needed, is it plain? Fix or delete what fails.

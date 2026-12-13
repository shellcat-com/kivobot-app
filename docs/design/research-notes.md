# UI pattern research notes

Researched on 2026-11-23 for the roster, chat, details panel, settings dialog, connect-apps catalogue, and team board. Untagged rules come from the sources linked under each pattern. Rules tagged *(opinion)* are my own judgement. Keys are written for macOS; section 10 maps Windows and Linux.

**Mobbin was not available.** Every Mobbin search returned "Mobbin MCP requires a paid plan", so no Mobbin screen informed this report. The evidence is platform guidance, vendor help pages, product write-ups, the Telegram Desktop source code, and the screenshots in `docs/design/reference/`. Links were read on 2026-11-23 (Apple pages from a local copy and the sosumi.ai mirror). I did not run the apps, so anything their documents do not state is tagged as opinion.

## 1. Right-click menus on list rows

**Do**
1. Order by frequency, most used nearest the pointer. Telegram Desktop's chat row runs: new window, archive, pin, mute, mark unread, folders, clear history, delete.
2. Keep to three groups and twelve items, with one submenu level of three to six items (Mute, Snooze, Copy).
3. Put destructive items last, in their own group, in the danger colour. Confirm them or offer Undo.
4. Hide items that do not apply. End a label with an ellipsis when it opens a dialog ("Rename…").
5. Keyboard: Shift+F10 or the Menu key opens the menu on the focused row. Focus lands on the first item, arrows and letters move, and Esc returns focus to the row.
6. Keep a submenu open while the pointer crosses diagonally towards it (Linear's "safe triangle").
7. Show shortcuts right-aligned and muted, as Linear and Windows do. Apple keeps them out of context menus, so omit them in native macOS menus. *(opinion)*

**Do not**
- Make the menu the only route to an action. Put each item in the command palette too.
- Nest submenus.
- Mix items with and without icons in one group.

**Best reference: Linear.** Its row menu carries almost every action, works the same in lists and boards, and doubles as a shortcut reference.

Sources: [Apple context menus](https://developer.apple.com/design/human-interface-guidelines/context-menus), [Apple menus](https://developer.apple.com/design/human-interface-guidelines/menus), [GNOME menus](https://developer.gnome.org/hig/patterns/controls/menus.html), [Microsoft menus](https://learn.microsoft.com/en-us/windows/apps/develop/ui/controls/menus-and-context-menus), [W3C menu pattern](https://www.w3.org/WAI/ARIA/apg/patterns/menubar/), [Linear](https://linear.app/now/invisible-details), [Telegram source](https://github.com/telegramdesktop/tdesktop/blob/dev/Telegram/SourceFiles/window/window_peer_menu.cpp), [Vercel guidelines](https://vercel.com/design/guidelines).

## 2. Snooze and "remind me later"

**Do**
1. Offer four or five presets plus "Custom…", each with its resolved time ("Tomorrow, 9:00 AM"), as the supplied thread-menu screenshot does.
2. Make Custom one popover: a calendar plus a field that parses "tom", "sat", "wed 8pm" (Things) or "for 2 weeks" (Linear). Step minutes by 15.
3. Give snooze one key (Linear uses H), and list it in the row menu and the command palette.
4. While snoozed, move the row to a "Snoozed" section and show a clock and the wake time. "Unsnooze" sits in the same menu.
5. Wake early when the item needs the user. Front cancels a snooze when a reply arrives. For us that is an approval, a question, or a failed run. *(opinion)*
6. On return, put the row at the top, as Gmail does, with a "Back from snooze" note and "Snooze again". *(note is opinion)*

**Do not**
- Merge snooze with reminders. In Linear a snooze hides the item, and a reminder leaves it in place and notifies later.
- Let snooze pause the bot. Only the row and its notifications go quiet. *(opinion)*
- Hide snoozed rows with no way to list them.

**Best reference: Things**, for the picker: presets, a calendar, and typed dates in one popover. Front is the reference for waking early.

Sources: [Things](https://culturedcode.com/things/features/), [Linear inbox](https://linear.app/docs/inbox), [Front](https://help.front.com/en/articles/2088), [Gmail](https://support.google.com/mail/answer/7622010), [Apple pickers](https://developer.apple.com/design/human-interface-guidelines/pickers).

## 3. Catalogues for connecting apps

**Do**
1. Top to bottom: a search field focused on open, category chips, then sections: "Connected", "Recommended", "On this Mac". *(section order is opinion)*
2. Use rows: icon, name, one line saying what a bot can do with it ("Search mail and draft replies"), one button on the right. *(opinion)*
3. Give the button four fixed-width states: "Connect", "Connecting…" with a spinner, "Connected" with a check, and "Reconnect" with a warning mark when sign-in expires. Zapier separates active from expired this way.
4. Show a detail view before the first connect: what it does, example requests, who made it, and two lists, "Can read" and "Can change".
5. Set permissions per tool at three levels: Always allow, Ask first, Blocked. Default writes and deletes to Ask first. Claude's directory groups tools this way.
6. Show a broken connection wherever the app is used: its row, the bot's details, the composer. *(opinion)*
7. Put Disconnect in the detail view and say what stops working. Zapier counts the automations that use a connection and confirms before deleting.

**Do not**
- Ask for every permission at install. Ask when a feature first needs it.
- Show "Connected" with colour alone. Use the word and a check.
- Send removal to a different screen from the one where the user connected. *(opinion)*

**Best reference: Claude's connector directory.** It is the closest match (an assistant gaining tools), and it documents the life cycle down to per-tool permission levels.

Sources: [Claude connectors](https://support.claude.com/en/articles/11724452-use-the-connectors-directory-to-extend-claude-s-capabilities), [Zapier](https://help.zapier.com/hc/en-us/articles/8496290788109-Manage-your-app-connections), [Notion](https://www.notion.com/help/add-and-manage-connections-with-the-api), [Raycast Store](https://manual.raycast.com/extensions), [Apple onboarding](https://developer.apple.com/design/human-interface-guidelines/onboarding).

## 4. Handing an item or a conversation to someone else

**Do**
1. Use one verb everywhere: "Hand off…" in the row menu, the chat header, and the command palette. *(opinion)*
2. Pick the target from a searchable list, recent first (Front). Rows show avatar, name, job, and state. Enter confirms.
3. Add one optional note field and a preview of what will be sent. Slack's forward dialog is destination, note, Forward.
4. Keep a person accountable. In Linear, assigning to an agent delegates the work, and the person stays the assignee.
5. Acknowledge at once (Linear: "An agent should provide instant feedback") and offer Undo in a toast. *(Undo is opinion)*
6. Mark both chats. Source: "Handed to Researcher", the note, "Open". Target: a quoted block, "From Kivo", the original, the note, a link back. *(layout is opinion)*
7. Keep the source line live with Linear's four states (thinking, waiting for input, executing, finished), then return the result there.

**Do not**
- Allow a silent hand-off between bots.
- Give an item two owners. Front allows one assignee.
- Send the whole history by default. Send the selection and say what was included. *(opinion)*

**Best reference: Linear's agent delegation.** It separates who is responsible from who does the work, and it publishes the rules.

Sources: [Linear agent guidelines](https://linear.app/developers/aig), [Linear agents](https://linear.app/docs/agents-in-linear), [Linear changelog](https://linear.app/changelog/2025-07-30-agent-interaction-guidelines-and-sdk), [Slack](https://slack.com/help/articles/203274767-Share-messages-in-Slack), [Front](https://help.front.com/en/articles/2344).

## 5. Status boards with live cards

**Do**
1. Card, top to bottom: avatar and bot name, one title line (two at most), a meta row with what started the run and a timer. No description (Linear).
2. Column header: name and count in tabular numerals. GitHub highlights the count when a column passes its limit. Keep the header sticky. *(sticky is opinion)*
3. Fix the column order to the workflow. Sort inside a column by one stable rule. *(opinion)*
4. Keep an empty column visible with one muted line ("Nothing waiting"). Offer "Hide empty columns", as Linear does.
5. Space peeks at a card without leaving the board (Linear). Enter opens the chat at that run.
6. Animate a move with transform and opacity only, about 200 ms. Hold the move while the pointer or focus is on the card. Keep scroll position when cards arrive above. *(opinion)*
7. Announce moves through a polite live region: "Researcher moved to Needs you".
8. Density: 8 px between cards, 12 px padding, columns 280 to 320 px, three metadata items at most. *(opinion)*

**Do not**
- Re-sort on every event. Re-order only when a card changes column. *(opinion)*
- Signal status with colour alone.
- Run pulses forever. Motion over five seconds needs a way to stop it.

**Best reference: Linear's board.** Cards stay small, peek replaces navigation, and a dragged card stays where it was put.

Sources: [Linear board](https://linear.app/docs/board-layout), [GitHub Projects](https://docs.github.com/en/issues/planning-and-tracking-with-projects/customizing-views-in-your-project/customizing-the-board-layout), [Vercel guidelines](https://vercel.com/design/guidelines), [WCAG 2.2.2](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html).

## 6. AI chat composers and message actions

**Do**
1. Composer: a growing text area, Enter sends, Shift+Enter adds a line, and a footer row holds attach, the model picker, and send.
2. One send button in a fixed spot, driven by run state: arrow, spinner, Stop square, retry. *(icons are opinion)*
3. Never lock the composer. During a run, Enter queues the message under the active turn, drag reorders, and Cmd+Enter or "Send now" interrupts (Cursor).
4. Model picker: a quiet text button naming the current model, favourites first, "/" to open (Raycast). The choice sticks to the bot.
5. "@" opens one filterable picker for bots, files, and apps and inserts a chip. Files also arrive by paste, drop, and button. *(opinion)*
6. Message actions show on hover and on keyboard focus: Copy, Retry, Edit. Up arrow in an empty composer edits the last message (Raycast).
7. Choice cards: one question, up to four lettered buttons, "Something else". One primary and one secondary action at most, and no scrolling inside the card.
8. Approval cards show the tool and the exact command, then scoped answers: "Allow once", "Allow in this chat", "Always allow" naming what it covers, "Deny". VS Code scopes approvals this way.

**Do not**
- Scroll the reader to the end of a long reply. Keep the start of the new message in view (NN/g).
- Move or hide Stop during a run.
- Move focus out of the composer when a card arrives. *(opinion)*

**Best reference: Cursor.** It documents queued, reordered, and send-now messages during a long run, the hard case for agent chat.

Sources: [Cursor](https://cursor.com/docs/agent/overview), [Raycast AI Chat](https://manual.raycast.com/ai/ai-chat), [AI Elements](https://elements.ai-sdk.dev/components/prompt-input), [OpenAI Apps SDK guidelines](https://developers.openai.com/apps-sdk/concepts/ui-guidelines), [VS Code approvals](https://code.visualstudio.com/docs/agents/run/approvals), [NN/g](https://www.nngroup.com/articles/ai-chatbots-design-guidelines/).

## 7. First run for tools that need local setup

**Do**
1. Run the checks at launch and show a checklist, one line per requirement: Ready, Checking, or Needs action. *(states are opinion)*
2. Give each failing line one button named for its action ("Open sign-in") and the manual path beneath. Tailscale uses one modal, "System Extension Approval Required", with "Open Settings".
3. Re-check every few seconds and when the window regains focus. Keep "Check again". *(opinion)*
4. Let people start with whatever is ready. Preselect the best option and defer the rest.
5. When a step needs a password, say why and whose. Docker's first launch offers recommended or advanced settings.
6. Write progress in words ("Checking Codex sign-in"), use a real bar when you can measure, and allow Cancel.
7. Keep an unresolved problem visible after setup. Tailscale keeps its warning in the menu bar.
8. Put a recovery kit in Settings: Restart, Reset to defaults, "Copy diagnostics" (Docker's Troubleshoot menu).

**Do not**
- Build a tour. Teach inside the first real task.
- Ask for permissions the first screen does not need.
- Show a bare "Loading", or an error without its next step.

**Best reference: Tailscale.** It names the blocker in plain words, gives one button that opens the right system pane, and keeps the warning until it is fixed.

Sources: [Tailscale](https://tailscale.com/docs/concepts/macos-sysext), [Docker permissions](https://docs.docker.com/desktop/setup/install/mac-permission-requirements/), [Docker troubleshooting](https://docs.docker.com/desktop/troubleshoot-and-support/troubleshoot/), [Apple onboarding](https://developer.apple.com/design/human-interface-guidelines/onboarding), [Apple progress](https://developer.apple.com/design/human-interface-guidelines/progress-indicators).

## 8. Character avatar systems

**The look to avoid.** One flat, rounded, single-colour body with two dark oval or dot eyes and little else. The supplied reference app, DiceBear's "Thumbs", and Microsoft's Mico all use it. Near relatives: OpenAI's Dots (coloured shapes with hats and glasses), Meta's Jolly (fuzzy, rosy cheeks), robot heads with antennae, sparkles, and glowing orbs.

**Do**
1. Design the silhouette first. Fill each avatar black at 24 px. If two can be confused, redraw one. *(the test is opinion)*
2. Spend few shapes: four to six at 24 px, more only from 64 px up, with a separate 24 px drawing. *(opinion, after Duolingo's "fewest details needed")*
3. On the 24 px grid keep every feature and gap at least 2 px, round the joins, and snap to whole pixels (Lucide).
4. Carry identity in shape plus one signature feature (an ear, a fold, a tail, a tool) and one asymmetry. Show the name beside it. *(opinion)*
5. Show state with one moving part and a static badge. *(opinion)* End loops within five seconds or offer an off switch, and honour reduced motion.
6. Find warmth in posture and timing: a lean towards the user, a small settle after a move. *(opinion)*

**Do not**
- Let eyes be the only feature or the only state signal.
- Tell bots apart by colour alone.
- Go toy-cute. Critics link cuddly agent mascots to misplaced trust and child-safety worries (Fortune).

**Best reference: Duolingo's cast.** Few shapes, clear silhouettes, and exaggerated key details keep many characters distinct on a small screen.

Sources: [Duolingo](https://blog.duolingo.com/shape-language-duolingos-art-style/), [Lucide](https://lucide.dev/guide/design/icon-design-guide), [Fortune](https://fortune.com/2026/10/02/meta-openai-ai-agent-mascots-jolly-dots-trust/), [DiceBear Thumbs](https://www.dicebear.com/styles/thumbs/), [TechCrunch on Mico](https://techcrunch.com/2025/10/23/microsofts-mico-is-a-clippy-for-the-ai-era) (search summary only), [WCAG 2.2.2](https://www.w3.org/WAI/WCAG22/Understanding/pause-stop-hide.html).

## 9. Three-column desktop apps on tablet and phone

**Do**
1. Use three width classes. From 1200 px: all three columns. From 840 to 1199 px: roster and chat, with details sliding over. Under 840 px: one pane. *(Android's breakpoints; the mapping is opinion)*
2. On a phone the roster is the home screen. Tapping a bot pushes the chat, and back returns. If the window narrows with a chat open, keep the chat.
3. Details become a bottom sheet on a phone, opened from the bot's name.
4. Use a bottom bar only for top-level places, up to five, with labels. Never hide or disable a tab.
5. Give every gesture a visible twin. Slack kept its swipes and added a button for each.
6. Touch targets are 44 pt. Input text is 16 px so iOS does not zoom. Pad with `env(safe-area-inset-*)` and keep the composer above the keyboard.
7. With two panes showing, keep the selected roster row highlighted. Replace hover with a long press. *(long press is opinion)*

**Do not**
- Hide primary navigation behind a swipe or a hamburger. Slack dropped that for "lack of discoverability".
- Squeeze three columns onto a tablet.
- Let the bar overflow into "More".

**Best reference: Slack mobile.** It is a three-column desktop app that replaced hidden drawers with a tab bar and explained why.

Sources: [Android size classes](https://developer.android.com/develop/ui/compose/layouts/adaptive/use-window-size-classes), [Android canonical layouts](https://developer.android.com/develop/ui/compose/layouts/adaptive/canonical-layouts), [Apple split views](https://developer.apple.com/design/human-interface-guidelines/split-views), [Apple tab bars](https://developer.apple.com/design/human-interface-guidelines/tab-bars), [Slack](https://slack.com/blog/productivity/simpler-more-organized-slack-mobile-app), [Linear mobile](https://linear.app/now/linear-liquid-glass).

## 10. The same app on macOS, Windows, and Linux

**Do**
1. Keep the system's window controls and build beside them: traffic lights top-left on macOS, caption buttons top-right on Windows in a 32 px bar (48 px with search), a GNOME header bar with actions at the start and the menu at the end.
2. Leave empty drag space. Double-click toggles maximise. Dim the bar when the window is inactive.
3. Map shortcuts per platform. Redo: Shift+Cmd+Z, Ctrl+Y (Windows), Shift+Ctrl+Z (GNOME). Quit: Cmd+Q, Alt+F4, Ctrl+Q. Settings: Cmd+comma, Ctrl+comma. Windows adds F2 to rename and F6 to switch panes. GNOME adds F9 for the side pane and F10 for the menu.
4. Print shortcuts natively: symbols in the order ⌃⌥⇧⌘ on macOS, "Ctrl+Shift+K" elsewhere (VS Code).
5. Use `system-ui` and name "Segoe UI Variable", which HTML does not pick by itself. Base size is 13 pt on macOS and 14/20 px on Windows, with nothing under 12 px. GNOME 48 and later use Adwaita Sans.
6. Use sentence case in our own UI everywhere. *(opinion)* Native menus follow the platform: title case on macOS, sentence case on Windows.
7. Add `scrollbar-gutter: stable` to scrolling panes. Test macOS with scroll bars set to Always.
8. Focus: `:focus-visible` only, with a 2 px ring at 3:1 contrast or a two-colour ring. Windows uses 2 px outside and 1 px inside.

**Do not**
- Draw your own window buttons. A fully custom title bar loses native window features (Tauri).
- Use Control as a custom modifier on macOS, or repurpose a standard shortcut.
- Put the only route to a control at the bottom of a macOS window or sidebar.
- Assume one browser engine. Tauri uses each system's web view: WebKit on macOS and Linux, Chromium on Windows. *(not re-checked today)*

**Best reference: VS Code.** One codebase, yet shortcuts and their labels follow each system and keyboard layout, and every binding can be changed.

Sources: [Apple keyboards](https://developer.apple.com/design/human-interface-guidelines/keyboards), [Apple windows](https://developer.apple.com/design/human-interface-guidelines/windows), [Windows title bar](https://learn.microsoft.com/en-us/windows/apps/design/basics/titlebar-design), [Windows accelerators](https://learn.microsoft.com/en-us/windows/apps/develop/input/keyboard-accelerators), [Windows typography](https://learn.microsoft.com/en-us/windows/apps/design/signature-experiences/typography), [Windows focus](https://learn.microsoft.com/en-us/windows/apps/develop/input/guidelines-for-visualfeedback), [GNOME header bars](https://developer.gnome.org/hig/patterns/containers/header-bars.html), [GNOME shortcuts](https://developer.gnome.org/hig/reference/keyboard.html), [Tauri](https://v2.tauri.app/learn/window-customization/), [VS Code](https://code.visualstudio.com/docs/configure/keybindings), [MDN scrollbar-gutter](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/scrollbar-gutter), [WCAG 2.4.13](https://www.w3.org/WAI/WCAG22/Understanding/focus-appearance.html).

## Findings that cut across patterns

- **Speed.** Answer every input within 100 ms ([Superhuman](https://blog.superhuman.com/superhuman-is-built-for-speed/)). Delay spinners 150 to 300 ms, then show them for at least 300 ms (Vercel).
- **Calm.** Linear's [2026 refresh](https://linear.app/now/behind-the-latest-design-refresh): "Don't compete for attention you haven't earned" and "Structure should be felt, not seen".

## Where this disagrees with the current plan

1. Master plan 8.4 builds avatars from a body shape, a colour, and two eyes. That is the look section 8 says to avoid.
2. Plan section 9 has an idle blink and a working bob that never end. WCAG 2.2.2 (level A) asks for a way to stop them, so add an app setting. *(opinion)*
3. Plan 8.6 gives Cmd+/ to the message box. Slack uses that key for its shortcut list, and GNOME uses Ctrl+?. *(opinion)*
4. Plan section 10 moves focus to an approval card when it appears, so a keystroke meant for the composer could answer it. *(opinion)*
5. Plan 8.1 turns the sidebar into a drawer below 760 px. On a phone the roster should be the home screen.
6. Journey J5 offers "Always allow" with no stated scope.

## Originality boundaries

Take rules, not looks: no copied layouts, wording, icons, colours, or characters.

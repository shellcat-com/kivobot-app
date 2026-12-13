# KivoBot design system

Written 2026-11-23. This file is the source of truth for how KivoBot looks, moves, and reads. The master plan (`docs/plans/kivobot-v1/02-master-plan.md`, section 8) says what each screen contains. Token values live in master plan 8.3 and in `packages/ui/src/tokens.css`. This file defines roles and rules. The lead owns it.

## Product feeling and principles

KivoBot should feel like a calm room where a small team is at work. You look in, see who is doing what, and step in only when someone needs you.

The relationships that produce that feeling:

- **Hierarchy.** The conversation comes first, the bots second, the controls third. The frame around them stays quiet.
- **Contrast.** Text contrast is high. Contrast between surfaces is low. Panels differ by a small step in lightness, not by a line around everything.
- **Density.** Comfortable where people read (the chat). Compact where people scan (lists, menus, the board).
- **Warmth.** It comes from the avatars, each bot's colour, and the words. It does not come from decoration.
- **Restraint.** One accent per view. A colour always means something: a bot's identity or a state.
- **Intensity.** Low. A small confirmation, never a celebration.

Six principles:

1. Show the state, not the machinery. "Running tests" beats a spinner, and a spinner beats nothing.
2. One clear next step on every screen and in every error.
3. Nothing important hides behind a hover or a gesture. Every action is also in the command palette.
4. The user is never surprised. Risky actions ask first, and quick actions offer Undo.
5. Fast. Every input gets a visible answer within 100 ms.
6. One name, one place. A thing has the same name and sits in the same spot everywhere.

## Audience and contexts

- A solo builder who keeps KivoBot open beside an editor, often in a narrow window, often in a dark room, for hours.
- A person with no technical background who wants a helpful bot in two clicks.
- Most looks are glances. The roster and the team board must be readable in one second.
- Later: the same person on a phone, checking what needs them.

## Color roles and tokens

Roles, from back to front:

| Token                                    | Role                                                 |
| ---------------------------------------- | ---------------------------------------------------- |
| `--bg`                                   | The window                                           |
| `--surface-1`                            | Sidebar and panel                                    |
| `--surface-2`                            | Cards and bot messages                               |
| `--surface-3`                            | Hover, inputs, pressed                               |
| `--border`                               | Lines, used sparingly                                |
| `--text`, `--text-muted`, `--text-faint` | Body, secondary, hints                               |
| `--accent`                               | The primary action, the focus ring, the fold mark    |
| `--warning`                              | Needs you, blocked                                   |
| `--danger`                               | Errors, destructive actions, Full auto               |
| `--success`                              | Done, shown briefly                                  |
| `--bot-<colour>`, `-soft`, `-ink`        | A bot's body, its message tint, and text on its body |
| `--sheet-rail`, `--sheet-ground`         | A sheet's side rail, and the ground under its rows   |
| `--card`, `--card-edge`                  | A card of rows in a sheet, and its hairline edge     |
| `--field`                                | Inputs, selects, steppers, the off switch track      |
| `--hover-wash`                           | A quiet hover on rows and links                      |
| `--scrim`, `--scrim-blur`                | The dimmed, blurred page behind a dialog             |

Rules:

- Each surface is one small step lighter than the one behind it in dark themes, and the reverse in light themes.
- Dark themes are deep and quiet: near black, tinted by the theme, with each surface one step lighter. Light themes put paper white cards on a soft tinted ground, never grey on grey.
- In a sheet, dark: rail `--bg`, ground `--surface-1`, cards `--surface-2`. Light: rail a little deeper than the ground, ground `--bg`, cards `--surface-1`.
- A bot's colour marks whose thing this is: its avatar, the tint of its messages, its chips. It never marks state.
- State colours never appear alone. Each comes with a word, an icon, or a shape.
- A theme changes token values only. Six themes ship: Kivo (default), Graphite, Moss, Canyon, Orchid, Paper. Each has a light look and a dark look, and the user picks the theme for each look separately. A custom theme has one look. Its custom CSS may set only the theme's colour tokens, at the theme's root, each to one plain colour (`--accent: #ff0066;`). Every other rule, property, and token is dropped, and so is a colour that makes text hard to read.
- `--contrast` strengthens borders and muted text for people who want more separation.

## Typography roles and scale

| Role    | Size | Weight | Use                                      |
| ------- | ---- | ------ | ---------------------------------------- |
| Title   | 20   | 600    | Dialog and screen titles                 |
| Section | 16   | 600    | Group headings                           |
| Body    | 14   | 400    | Messages, rows                           |
| Small   | 13   | 400    | Second lines, help text                  |
| Caption | 12   | 500    | Labels, counts, times                    |
| Code    | 13   | 400    | Commands, paths, diffs, in the code font |
| Prompt  | 14   | 400    | The message box, in the prompt font      |

- Fonts are each system's own. Nothing is bundled or downloaded.
- Sizes scale from `--size-ui`. Nothing is smaller than 12 px.
- Line height is 1.5 for body text and 1.3 for titles.
- Counts and timers use tabular numerals so they do not jitter.
- A chat line is at most about 72 characters wide.
- Weight and size carry hierarchy. Colour does not.

## Spacing and layout

- A 4 px scale: 4, 8, 12, 16, 24, 32, 48.
- Roster rows are 56 px tall. Menu rows are 32 px. Board cards have 12 px padding and 8 px between them.
- Three columns on a wide screen: roster 288 px, chat up to the chosen width, details 360 px. Master plan 8.11 gives the layout for each width.
- One primary action per surface.
- Group related things by distance first, then by a surface step, and by a line only if both fail.

## Shape, radius, depth, and materials

- Radii: 6 for controls, 10 for cards and menus, 14 for dialogs, 20 for sheets, full for pills and badges.
- Depth: two shadow levels, used only for things that float (menus, popovers, dialogs, notices). A card inside a sheet gets only `--card-edge`: a hairline, plus a faint light top edge in dark or a 1 px soft shadow in light. Flat everywhere else.
- No glass and no gradients on surfaces. Three exceptions: the scrim behind a dialog is blurred so the page behind cannot be read, a sheet's content fades softly under its header while it scrolls, and a theme swatch is a soft wash (see Theme swatch below).
- Two-tone shapes are the facets of an avatar and the fold on the selected Settings section: a paper chip whose top right corner is folded over, the flap in `--accent`.

## Iconography, imagery, and illustration

**Icons.** Lucide, at 16 or 20 px, with a 1.5 px stroke. An icon stands alone only for a common action (close, search, send). Any other icon has a label or a tooltip.

**Avatars: paper folds.** KivoBot's bots are small folded-paper figures, such as a crane, a fox, a boat, and a kite.

- Two to four flat facets in two tones of one colour. No eyes, no face, no outline stroke.
- Identity is the outline. Fill any fold black at 24 px and it must still be recognisable, and no two may be confused.
- Each fold has one asymmetry and one flap that can move: a wing, an ear, a sail, a tail.
- At 24 px a simpler drawing is used. Every feature and gap is at least 2 px, on whole pixels.
- State shows three ways at once: the flap's position, the figure's lean, and a small badge at the corner whose shape differs per state.
- Warmth comes from posture and timing: a lean towards you when it needs you, a small settle when it finishes.
- Twelve folds, ten colours. Later: paper patterns and a second accent colour.
- A first sketch is in `docs/design/avatar-sketch.png`, with its source in `docs/design/avatar-sketch.html`. It shows the idea. It is not the final art.

**App tiles.** Each app shows its real logo (lead decision, UI round 1). An online app shows its brand glyph from `simple-icons` (CC0) on a tile in the brand's colour, with a white or near-black glyph, whichever has more contrast. A brand that `simple-icons` lacks, and a custom connector, shows its site's own icon on a quiet tile. A Mac app shows the icon of the app installed on this Mac. The daemon fetches and caches every logo; the browser never fetches one from another site. Until a logo loads, and when it cannot, the tile falls back to a letter on a coloured tile (online), a plain icon (Mac), or a plug (custom). A connected app carries a small check badge on its tile's corner.

**Empty states.** One small fold figure and one line of text with one action. No stock illustration.

## Component language

| Family         | Rules                                                                                                                                                                                                                                                                                                                                           |
| -------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Row            | Avatar or tile, a name, one line, and at most one control at the right. Used for bots, apps, templates, and models                                                                                                                                                                                                                              |
| Card           | A question for the user or a unit of work. Title, the exact detail, and at most three buttons. Approval, question, connect, and run cards                                                                                                                                                                                                       |
| Dialog         | One job. A title, the content, and the action at the bottom right. Esc closes it                                                                                                                                                                                                                                                                |
| Document reply | A long or structured bot reply (headings, a table, long lists). No tint: the bot's 24 px avatar, name and time above, then the text at the reading width with line height 1.6 and 12/24/16 px gaps between paragraphs, sections and blocks. Short replies keep the tinted bubble. A reply switches to this layout at most once while it streams |
| Note box       | A callout inside a reply, from `> **Note**` or `> [!NOTE]` (also Tip, Warning, Caution). A soft tint of its state colour, a 3 px edge, an icon and the kind's word, so it never depends on colour alone                                                                                                                                         |
| Settings       | A large sheet: a full-height rail (search, sections, the user), a slim header, and a centred column that opens at the top                                                                                                                                                                                                                       |
| Settings row   | Title and one line of help on the left, one control on the right. A reset icon only while the value is not the default                                                                                                                                                                                                                          |
| Theme swatch   | One look of a theme as a folded-paper disc: a soft wash from the window colour through the card colour to the accent, one corner folded over in the accent. Its own button, named "Moss, light look". In use: a ring and a sun or moon badge. The only gradient on a control                                                                    |
| Theme editor   | Docked on the right edge of the Settings sheet, full height, beside the grid; a sheet at the bottom below 1000 px. Header, scrolling body, footer with Cancel and Save theme. Custom CSS sets colour tokens only, each to one plain colour                                                                                                      |
| Sheet          | A dialog's form on a phone. Slides up from the bottom                                                                                                                                                                                                                                                                                           |
| Menu           | At most twelve items in four groups, one submenu level, destructive items last and alone                                                                                                                                                                                                                                                        |
| Popover        | A small choice near what opened it. Never holds a form with more than three fields                                                                                                                                                                                                                                                              |
| Notice         | A short line at the bottom with an optional Undo. Leaves after five seconds                                                                                                                                                                                                                                                                     |
| Chip           | A mention, a category, or a tag. One line, never wraps                                                                                                                                                                                                                                                                                          |
| Helper block   | One helper inside a chat: its real provider and model, its role, one title line, and its state. It opens to show the helper's work                                                                                                                                                                                                              |
| Verdict block  | A second opinion in the chat: the model that checked, the answer it checked, the verdict, and one button that sends the findings to the bot                                                                                                                                                                                                     |
| Button         | Primary: filled accent, one per surface. Secondary: a quiet surface. Text: no surface. Danger: only for the destructive step itself                                                                                                                                                                                                             |

Buttons say what they do: "Create bot", "Allow once", "Hand off". Never "OK" or "Submit".

## Interaction states

- Every control has rest, hover, pressed, keyboard focus, disabled, and busy. A disabled control says why on hover or beside it.
- A roster row can be selected, unread, needs you, snoozed, or paused. Each has a mark that is more than a colour.
- A card is pending, decided, or expired. A decided card says what was decided.
- A connection button reads Connect, Connecting, Connected, or Reconnect, at a fixed width.
- Loading: nothing for the first 200 ms, then a skeleton in the shape of the content. A spinner only inside a button.
- An error says what happened and what to do next, and sits next to the thing that failed.
- An empty state has one line and one action.

## Motion and haptics

- Durations: 120 ms for hover and press, 180 ms for popovers and tabs, 240 ms for panels, dialogs, and sheets. Easing `cubic-bezier(0.2, 0, 0, 1)`.
- Only position and opacity animate, and a dialog also grows from 98 % as it opens. Every animation can be interrupted. Reduced motion removes all of it.
- Motion explains a change: where something came from, where it went, what state it is in. Nothing moves for decoration.
- A list never moves an item that is under the pointer or has focus.
- Avatars: one moving part. Any motion longer than five seconds stops when "Animate avatars" is off.
- No haptics in version 1.

## Accessibility and reduced effects

- Text contrast is at least 4.5 to 1. Large text and control borders are at least 3 to 1. Every theme is checked.
- Everything works with the keyboard. Focus is always visible as a 2 px ring, and it never moves by itself. One exception: the message box shows focus as a 2 px accent border drawn inside its own edge (no outer ring), because the box is large and always present; the border reaches 3:1 against the box in every theme.
- No information is carried by colour alone or by motion alone.
- `prefers-reduced-motion` and the "Animate avatars" switch both give a still interface that loses nothing.
- Touch targets are at least 44 px on touch screens and 32 px elsewhere.
- The interface works at 200% zoom.
- New messages are announced politely. A card that needs the user is announced at once.

## Responsive/adaptive behavior

- Three width classes: three columns from 1200 px, two from 840 px, one below. On a phone the roster is the home screen, details is a bottom sheet, and a bottom bar holds Bots, Board, Apps, and Settings.
- Every gesture has a visible button that does the same thing. A long press opens what right-click opens.
- The main modifier key is Cmd on macOS and Ctrl on Windows and Linux. Shortcuts are printed the way each system prints them.
- Windows keep the system's own window buttons.
- Master plan 8.11 has the full rules.

## Content voice

- Sentence case everywhere. Short sentences. Common words.
- One name per thing: bot, provider, app, routine, memory, team board, hand off, snooze, pause.
- No exclamation marks, no jokes in errors, no blame.
- Times are written as people say them: "Tomorrow, 9:00 AM", "in 3 hours".
- A bot's own words are the bot's. The app's words are plain and never pretend to be a bot.

## Do

- Keep each screen to one job.
- Use the bot's colour to show whose thing it is.
- Say exactly what an approval covers.
- Offer Undo instead of asking "Are you sure?" for anything that can be undone.
- Put every action in the command palette.
- Test each screen in dark and light, in all six themes, and at 1440, 1000, and 390 px wide.

## Do not

- Do not draw a rounded body with two eyes, a robot head, a hat, or glasses.
- Do not use a bundled font or a stock illustration. Third-party logos appear only on app tiles.
- Do not use a fixed colour, size, or font in a component. Use a token.
- Do not show a spinner without words for more than two seconds.
- Do not move focus by itself, and do not scroll the reader to the end of a long reply.
- Do not nest a submenu inside a submenu.
- Do not make colour or motion the only signal for anything.

## Reference sources and originality notes

| Reference                                                                                         | What we learned                                                                                                           | How KivoBot differs                                                                                             |
| ------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| The Grok Bot app (owner's screenshots, `docs/design/reference/grokbot-app/`)                      | A roster of bots instead of a list of chats, one chat per bot, a create dialog with three fields, lettered question cards | Our own avatars, colours, and wording. We add a details panel, a team board, a model picker, and visible memory |
| T3 Code (owner's screenshots, `docs/design/reference/t3code-settings/` and `t3code-thread-menu/`) | A settings dialog with search, a provider list with details, appearance controls, one row menu with every action          | Our own components and themes. The menu's items fit bots, not threads                                           |
| Linear, Things, Cursor, Tailscale, Slack, VS Code (through `docs/design/research-notes.md`)       | Rules for menus, snooze, boards, the message box, first run, phone layout, and three desktops                             | We take rules, not looks                                                                                        |
| Paper folding                                                                                     | The avatar concept                                                                                                        | Original drawings. No existing mascot is traced or imitated                                                     |

The common look for AI bots today is a flat rounded body with two eyes. KivoBot avoids it on purpose, so nobody can mistake it for another product.

# @kivobot/ui

Design tokens, six themes, the primitive components, and the paper-fold avatars.
`DESIGN.md` at the repository root says how things look. Master plan 8.2 to 8.4, 8.7, 9, and 10
say what is here.

## Use

- CSS: import `@kivobot/ui/styles.css` once from the app's Tailwind entry. It loads Tailwind's
  preflight and utilities, `tokens.css`, and the avatar styles. Tailwind's default theme is left
  out, so every utility maps to a token (`bg-surface-2`, `text-muted`, `rounded-card`,
  `text-caption`, `font-code`, `shadow-1`). Plain CSS can import `@kivobot/ui/tokens.css` alone.
- Theme: call `applyAppearance(appearance)` before first paint and after every change. It writes
  the scheme, the theme, `--contrast`, `--chat-width`, and the fonts and sizes onto `<html>`.
  `DEFAULT_APPEARANCE` has the defaults. With `colorScheme: "system"` it follows the system
  while the app runs.
- Gallery: `bun run gallery` from the repository root, then open http://127.0.0.1:47132/.
  `?theme=moss&scheme=light&contrast=1.2&animate=0` opens any combination.

## What is exported

| Group            | Names                                                                                                                                                                                                          |
| ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Primitives (8.2) | `Button`, `IconButton`, `Input`, `Textarea`, `Select`, `Switch`, `Dialog`, `Popover`, `Menu`, `Tabs`, `Tooltip`, `Toast`, `Card`, `Badge`, `Kbd`, `ScrollArea`, `Skeleton`, `Avatar`, `BotAvatar`, `StatusDot` |
| Extra pieces     | `Slider` (for the contrast slider), `ContextMenu` (same look as `Menu`), `ToastProvider`, `Spinner`, `formatShortcut`, `buttonClass`, `cn`                                                                     |
| Avatars          | `BotAvatar`, `AVATAR_SHAPES`, `AVATAR_COLORS`, `BOT_STATES`, `AVATAR_SIZES`, `FOLDS`, `postureFor`, and the types `AvatarShape`, `AvatarColor`, `BotState`                                                     |
| Themes           | `THEMES`, `THEME_IDS`, `ThemeId`, `Appearance`, `DEFAULT_APPEARANCE`, `applyAppearance`, `CHAT_WIDTHS`, `INTERFACE_FONTS`, `CODE_FONTS`, `contrastPairs`                                                       |

The avatar names match master plan 6.1 exactly. They are defined here, not imported from
`@kivobot/contracts`.

## BotAvatar

`<BotAvatar shape="fox" color="ember" state="working" size={40} isPrimary label="Scout" />`

- Twelve folds, ten colours, sizes 24, 32, 40, 64, and 96. Below 28 px a simpler drawing on a
  24 grid is used, with every point on a whole pixel.
- State shows three ways at once: the flap, the lean, and a corner badge whose shape differs per
  state. `waiting_approval` and `waiting_user` share the "Waiting for the user" look in section 9.
- `animate={false}` or `prefers-reduced-motion: reduce` stops all motion. Posture and badge stay.
- With `label`, the accessible name is "{label}, {state}". Without it the avatar is decorative.
- The badge sits on a ring in `--avatar-ring`, which defaults to `--bg`. Set it to the surface
  behind the avatar, such as `[--avatar-ring:var(--surface-1)]` in the sidebar.

## Tokens added beside 8.3

The names in 8.3 are unchanged. These were added:

| Token                                                                                                                  | Why                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `--ink-on-fill`                                                                                                        | Text on filled accent, success, warning, and danger (primary and danger buttons, badges). `--bg` in dark, `--surface-1` in light |
| `--border-control`                                                                                                     | The edge of inputs, switches, and sliders. Section 10 asks 3 to 1 for control borders, and `--border` is kept quiet for lines    |
| `--bot-<colour>-hi`, `--bot-<colour>-lo`                                                                               | The two facet tones of an avatar, derived from `--bot-<colour>`                                                                  |
| `--border-base`, `--text-muted-base`, `--text-faint-base`, `--border-control-base`                                     | The theme's raw values. The visible tokens mix them with `--text` or `--bg` by `--contrast`                                      |
| `--contrast-up`, `--contrast-down`, `--shadow-color`                                                                   | Helpers for the above and for the two shadows                                                                                    |
| `--size-title`, `--size-section`, `--size-body`, `--size-small`, `--size-caption`, `--leading-body`, `--leading-title` | The type scale in DESIGN.md, scaled from `--size-ui`. Nothing goes below 12 px                                                   |
| `--space-unit`, `--space-1` to `--space-12`, `--radius-*`, `--duration-*`, `--ease`                                    | Spacing, radii, and motion from DESIGN.md                                                                                        |
| `--roster-width`, `--panel-width`, `--row-height`, `--menu-row-height`, `--control-height`, `--control-height-lg`      | Layout sizes from 8.1 and DESIGN.md. Controls grow to 44 px on touch screens                                                     |
| `--code-white-space`                                                                                                   | Word wrap for code, from `appearance.wordWrap`                                                                                   |

## Token values changed from 8.3

Only the Kivo theme has values in 8.3. Each change fixes a pair that was below section 10.

| Token          | Scheme | 8.3       | Now       | Reason                                                                        |
| -------------- | ------ | --------- | --------- | ----------------------------------------------------------------------------- |
| `--text-faint` | Dark   | `#74879c` | `#8a9db2` | Hints and placeholders are text. The old value was 3.42 to 1 on `--surface-3` |
| `--text-muted` | Light  | `#566575` | `#4f5e6e` | 4.19 to 1 on the rose message tint                                            |
| `--text-faint` | Light  | `#7d8c9c` | `#586777` | 2.79 to 1 on `--surface-3`                                                    |
| `--success`    | Light  | `#1f8a56` | `#1a784a` | 3.84 to 1 as text on `--surface-2`, 3.62 to 1 on `--surface-3`                |
| `--warning`    | Light  | `#a86a00` | `#8a5700` | 3.92 to 1 as text on `--surface-2`                                            |
| `--danger`     | Light  | `#c23a30` | `#be392f` | 4.43 to 1 as text on `--surface-3`                                            |

Text faint now sits close to text muted. Both are text, so both need 4.5 to 1 on every surface.

## Contrast table

Text pairs need 4.5 to 1. The accent (focus ring) and control borders need 3 to 1.

<!-- contrast table: start -->

Measured at contrast 1 with the WCAG 2 formula. 780 pairs, 0 below the minimum.
Generated by `bun run --filter @kivobot/ui contrast`. Do not edit by hand.

### Dark

| Pair                              | Needs | Kivo  | Graphite | Moss  | Canyon | Orchid | Paper |
| --------------------------------- | ----- | ----- | -------- | ----- | ------ | ------ | ----- |
| `text` on `bg`                    | 4.5   | 16.21 | 16.59    | 16.58 | 16.41  | 16.33  | 15.61 |
| `text` on `surface-1`             | 4.5   | 15.42 | 15.87    | 15.75 | 15.78  | 15.67  | 14.95 |
| `text` on `surface-2`             | 4.5   | 14.22 | 15.02    | 14.76 | 14.91  | 14.77  | 14.06 |
| `text` on `surface-3`             | 4.5   | 12.74 | 13.60    | 13.22 | 13.63  | 13.42  | 12.79 |
| `text-muted` on `bg`              | 4.5   | 8.54  | 8.30     | 8.94  | 8.94   | 8.85   | 8.91  |
| `text-muted` on `surface-1`       | 4.5   | 8.12  | 7.94     | 8.50  | 8.60   | 8.50   | 8.54  |
| `text-muted` on `surface-2`       | 4.5   | 7.49  | 7.52     | 7.96  | 8.13   | 8.01   | 8.03  |
| `text-muted` on `surface-3`       | 4.5   | 6.71  | 6.81     | 7.13  | 7.43   | 7.27   | 7.30  |
| `text-faint` on `bg`              | 4.5   | 6.80  | 6.35     | 6.96  | 6.72   | 6.63   | 6.80  |
| `text-faint` on `surface-1`       | 4.5   | 6.47  | 6.08     | 6.61  | 6.47   | 6.36   | 6.51  |
| `text-faint` on `surface-2`       | 4.5   | 5.97  | 5.76     | 6.20  | 6.11   | 6.00   | 6.13  |
| `text-faint` on `surface-3`       | 4.5   | 5.35  | 5.21     | 5.55  | 5.59   | 5.45   | 5.57  |
| `success` on `bg`                 | 4.5   | 8.55  | 8.82     | 9.50  | 8.74   | 8.74   | 8.81  |
| `success` on `surface-1`          | 4.5   | 8.13  | 8.44     | 9.02  | 8.41   | 8.39   | 8.44  |
| `success` on `surface-2`          | 4.5   | 7.50  | 7.99     | 8.45  | 7.95   | 7.91   | 7.94  |
| `success` on `surface-3`          | 4.5   | 6.72  | 7.24     | 7.57  | 7.27   | 7.18   | 7.22  |
| `warning` on `bg`                 | 4.5   | 10.22 | 10.55    | 10.43 | 11.55  | 10.45  | 10.24 |
| `warning` on `surface-1`          | 4.5   | 9.72  | 10.10    | 9.91  | 11.11  | 10.03  | 9.81  |
| `warning` on `surface-2`          | 4.5   | 8.97  | 9.56     | 9.29  | 10.50  | 9.46   | 9.23  |
| `warning` on `surface-3`          | 4.5   | 8.03  | 8.65     | 8.32  | 9.60   | 8.59   | 8.39  |
| `danger` on `bg`                  | 4.5   | 6.64  | 6.85     | 6.78  | 7.19   | 7.14   | 6.86  |
| `danger` on `surface-1`           | 4.5   | 6.32  | 6.56     | 6.44  | 6.92   | 6.85   | 6.57  |
| `danger` on `surface-2`           | 4.5   | 5.83  | 6.21     | 6.03  | 6.54   | 6.46   | 6.18  |
| `danger` on `surface-3`           | 4.5   | 5.22  | 5.62     | 5.40  | 5.98   | 5.87   | 5.62  |
| `ink-on-fill` on `accent`         | 4.5   | 10.29 | 8.21     | 11.02 | 8.68   | 8.53   | 8.93  |
| `ink-on-fill` on `success`        | 4.5   | 8.55  | 8.82     | 9.50  | 8.74   | 8.74   | 8.81  |
| `ink-on-fill` on `warning`        | 4.5   | 10.22 | 10.55    | 10.43 | 11.55  | 10.45  | 10.24 |
| `ink-on-fill` on `danger`         | 4.5   | 6.64  | 6.85     | 6.78  | 7.19   | 7.14   | 6.86  |
| `accent` on `bg`                  | 3     | 10.29 | 8.21     | 11.02 | 8.68   | 8.53   | 8.93  |
| `accent` on `surface-1`           | 3     | 9.78  | 7.85     | 10.47 | 8.34   | 8.19   | 8.56  |
| `accent` on `surface-2`           | 3     | 9.02  | 7.43     | 9.81  | 7.89   | 7.72   | 8.05  |
| `border-control` on `bg`          | 3     | 3.89  | 3.82     | 3.91  | 3.72   | 3.80   | 3.75  |
| `border-control` on `surface-1`   | 3     | 3.70  | 3.65     | 3.71  | 3.58   | 3.64   | 3.59  |
| `border-control` on `surface-2`   | 3     | 3.41  | 3.46     | 3.48  | 3.38   | 3.43   | 3.38  |
| `border-control` on `surface-3`   | 3     | 3.06  | 3.13     | 3.11  | 3.09   | 3.12   | 3.07  |
| `text` on `bot-ember-soft`        | 4.5   | 11.02 | 11.64    | 11.49 | 11.49  | 11.42  | 10.81 |
| `text-muted` on `bot-ember-soft`  | 4.5   | 5.81  | 5.82     | 6.20  | 6.26   | 6.19   | 6.17  |
| `bot-ember-ink` on `bot-ember`    | 4.5   | 6.80  | 6.80     | 6.80  | 6.80   | 6.80   | 6.80  |
| `text` on `bot-amber-soft`        | 4.5   | 10.18 | 10.69    | 10.50 | 10.56  | 10.53  | 9.92  |
| `text-muted` on `bot-amber-soft`  | 4.5   | 5.36  | 5.35     | 5.66  | 5.75   | 5.71   | 5.67  |
| `bot-amber-ink` on `bot-amber`    | 4.5   | 9.97  | 9.97     | 9.97  | 9.97   | 9.97   | 9.97  |
| `text` on `bot-lime-soft`         | 4.5   | 9.95  | 10.62    | 10.23 | 10.53  | 10.39  | 9.80  |
| `text-muted` on `bot-lime-soft`   | 4.5   | 5.24  | 5.31     | 5.52  | 5.74   | 5.63   | 5.59  |
| `bot-lime-ink` on `bot-lime`      | 4.5   | 10.57 | 10.57    | 10.57 | 10.57  | 10.57  | 10.57 |
| `text` on `bot-mint-soft`         | 4.5   | 10.07 | 10.83    | 10.42 | 10.76  | 10.58  | 10.05 |
| `text-muted` on `bot-mint-soft`   | 4.5   | 5.31  | 5.42     | 5.62  | 5.87   | 5.73   | 5.74  |
| `bot-mint-ink` on `bot-mint`      | 4.5   | 9.89  | 9.89     | 9.89  | 9.89   | 9.89   | 9.89  |
| `text` on `bot-teal-soft`         | 4.5   | 10.33 | 11.10    | 10.67 | 11.03  | 10.95  | 10.31 |
| `text-muted` on `bot-teal-soft`   | 4.5   | 5.44  | 5.55     | 5.76  | 6.01   | 5.94   | 5.89  |
| `bot-teal-ink` on `bot-teal`      | 4.5   | 8.85  | 8.85     | 8.85  | 8.85   | 8.85   | 8.85  |
| `text` on `bot-sky-soft`          | 4.5   | 10.49 | 11.25    | 11.01 | 11.21  | 11.10  | 10.58 |
| `text-muted` on `bot-sky-soft`    | 4.5   | 5.53  | 5.63     | 5.94  | 6.11   | 6.02   | 6.04  |
| `bot-sky-ink` on `bot-sky`        | 4.5   | 7.93  | 7.93     | 7.93  | 7.93   | 7.93   | 7.93  |
| `text` on `bot-indigo-soft`       | 4.5   | 10.73 | 11.47    | 11.27 | 11.42  | 11.27  | 10.79 |
| `text-muted` on `bot-indigo-soft` | 4.5   | 5.65  | 5.74     | 6.08  | 6.22   | 6.11   | 6.16  |
| `bot-indigo-ink` on `bot-indigo`  | 4.5   | 7.01  | 7.01     | 7.01  | 7.01   | 7.01   | 7.01  |
| `text` on `bot-violet-soft`       | 4.5   | 10.68 | 11.39    | 11.21 | 11.30  | 11.17  | 10.69 |
| `text-muted` on `bot-violet-soft` | 4.5   | 5.63  | 5.70     | 6.05  | 6.16   | 6.06   | 6.11  |
| `bot-violet-ink` on `bot-violet`  | 4.5   | 7.22  | 7.22     | 7.22  | 7.22   | 7.22   | 7.22  |
| `text` on `bot-rose-soft`         | 4.5   | 10.84 | 11.38    | 11.24 | 11.26  | 11.14  | 10.59 |
| `text-muted` on `bot-rose-soft`   | 4.5   | 5.71  | 5.69     | 6.06  | 6.14   | 6.04   | 6.05  |
| `bot-rose-ink` on `bot-rose`      | 4.5   | 7.50  | 7.50     | 7.50  | 7.50   | 7.50   | 7.50  |
| `text` on `bot-slate-soft`        | 4.5   | 10.48 | 11.19    | 10.95 | 11.11  | 11.02  | 10.36 |
| `text-muted` on `bot-slate-soft`  | 4.5   | 5.52  | 5.60     | 5.90  | 6.06   | 5.97   | 5.92  |
| `bot-slate-ink` on `bot-slate`    | 4.5   | 8.01  | 8.01     | 8.01  | 8.01   | 8.01   | 8.01  |

### Light

| Pair                              | Needs | Kivo  | Graphite | Moss  | Canyon | Orchid | Paper |
| --------------------------------- | ----- | ----- | -------- | ----- | ------ | ------ | ----- |
| `text` on `bg`                    | 4.5   | 14.50 | 15.43    | 14.66 | 14.78  | 14.87  | 14.18 |
| `text` on `surface-1`             | 4.5   | 16.46 | 17.70    | 16.75 | 16.79  | 16.95  | 16.02 |
| `text` on `surface-2`             | 4.5   | 15.30 | 16.40    | 15.52 | 15.57  | 15.77  | 14.96 |
| `text` on `surface-3`             | 4.5   | 13.70 | 14.36    | 13.69 | 13.43  | 13.56  | 12.74 |
| `text-muted` on `bg`              | 4.5   | 5.86  | 6.71     | 5.96  | 6.31   | 6.52   | 6.78  |
| `text-muted` on `surface-1`       | 4.5   | 6.65  | 7.70     | 6.82  | 7.17   | 7.44   | 7.66  |
| `text-muted` on `surface-2`       | 4.5   | 6.18  | 7.13     | 6.32  | 6.65   | 6.92   | 7.15  |
| `text-muted` on `surface-3`       | 4.5   | 5.53  | 6.25     | 5.57  | 5.74   | 5.95   | 6.09  |
| `text-faint` on `bg`              | 4.5   | 5.11  | 5.32     | 5.20  | 5.25   | 5.39   | 5.78  |
| `text-faint` on `surface-1`       | 4.5   | 5.80  | 6.11     | 5.94  | 5.97   | 6.15   | 6.54  |
| `text-faint` on `surface-2`       | 4.5   | 5.39  | 5.66     | 5.51  | 5.53   | 5.72   | 6.10  |
| `text-faint` on `surface-3`       | 4.5   | 4.82  | 4.95     | 4.85  | 4.77   | 4.92   | 5.20  |
| `success` on `bg`                 | 4.5   | 4.83  | 4.90     | 5.12  | 5.01   | 5.00   | 5.31  |
| `success` on `surface-1`          | 4.5   | 5.48  | 5.62     | 5.85  | 5.69   | 5.71   | 6.00  |
| `success` on `surface-2`          | 4.5   | 5.10  | 5.21     | 5.42  | 5.28   | 5.31   | 5.60  |
| `success` on `surface-3`          | 4.5   | 4.56  | 4.56     | 4.78  | 4.55   | 4.57   | 4.77  |
| `warning` on `bg`                 | 4.5   | 5.37  | 5.31     | 5.33  | 5.27   | 5.28   | 5.74  |
| `warning` on `surface-1`          | 4.5   | 6.10  | 6.10     | 6.10  | 5.98   | 6.02   | 6.48  |
| `warning` on `surface-2`          | 4.5   | 5.67  | 5.65     | 5.65  | 5.55   | 5.60   | 6.05  |
| `warning` on `surface-3`          | 4.5   | 5.07  | 4.95     | 4.98  | 4.78   | 4.82   | 5.15  |
| `danger` on `bg`                  | 4.5   | 4.85  | 5.05     | 5.07  | 5.32   | 5.02   | 5.44  |
| `danger` on `surface-1`           | 4.5   | 5.50  | 5.80     | 5.80  | 6.05   | 5.73   | 6.14  |
| `danger` on `surface-2`           | 4.5   | 5.12  | 5.37     | 5.37  | 5.61   | 5.33   | 5.74  |
| `danger` on `surface-3`           | 4.5   | 4.58  | 4.70     | 4.74  | 4.84   | 4.58   | 4.89  |
| `ink-on-fill` on `accent`         | 4.5   | 4.81  | 6.67     | 6.05  | 5.62   | 6.32   | 7.42  |
| `ink-on-fill` on `success`        | 4.5   | 5.48  | 5.62     | 5.85  | 5.69   | 5.71   | 6.00  |
| `ink-on-fill` on `warning`        | 4.5   | 6.10  | 6.10     | 6.10  | 5.98   | 6.02   | 6.48  |
| `ink-on-fill` on `danger`         | 4.5   | 5.50  | 5.80     | 5.80  | 6.05   | 5.73   | 6.14  |
| `accent` on `bg`                  | 3     | 4.24  | 5.81     | 5.29  | 4.95   | 5.54   | 6.57  |
| `accent` on `surface-1`           | 3     | 4.81  | 6.67     | 6.05  | 5.62   | 6.32   | 7.42  |
| `accent` on `surface-2`           | 3     | 4.47  | 6.18     | 5.60  | 5.21   | 5.88   | 6.93  |
| `border-control` on `bg`          | 3     | 3.27  | 3.40     | 3.31  | 3.42   | 3.37   | 3.42  |
| `border-control` on `surface-1`   | 3     | 3.72  | 3.90     | 3.79  | 3.88   | 3.84   | 3.86  |
| `border-control` on `surface-2`   | 3     | 3.45  | 3.62     | 3.51  | 3.60   | 3.57   | 3.61  |
| `border-control` on `surface-3`   | 3     | 3.09  | 3.17     | 3.09  | 3.11   | 3.07   | 3.07  |
| `text` on `bot-ember-soft`        | 4.5   | 12.27 | 13.24    | 12.45 | 12.58  | 12.73  | 12.08 |
| `text-muted` on `bot-ember-soft`  | 4.5   | 4.95  | 5.76     | 5.07  | 5.37   | 5.58   | 5.78  |
| `bot-ember-ink` on `bot-ember`    | 4.5   | 5.00  | 5.00     | 5.00  | 5.00   | 5.00   | 5.00  |
| `text` on `bot-amber-soft`        | 4.5   | 12.38 | 13.27    | 12.57 | 12.60  | 12.75  | 12.19 |
| `text-muted` on `bot-amber-soft`  | 4.5   | 5.00  | 5.77     | 5.11  | 5.38   | 5.59   | 5.83  |
| `bot-amber-ink` on `bot-amber`    | 4.5   | 5.41  | 5.41     | 5.41  | 5.41   | 5.41   | 5.41  |
| `text` on `bot-lime-soft`         | 4.5   | 12.38 | 13.26    | 12.56 | 12.67  | 12.82  | 12.17 |
| `text-muted` on `bot-lime-soft`   | 4.5   | 5.00  | 5.77     | 5.11  | 5.41   | 5.63   | 5.82  |
| `bot-lime-ink` on `bot-lime`      | 4.5   | 5.42  | 5.42     | 5.42  | 5.42   | 5.42   | 5.42  |
| `text` on `bot-mint-soft`         | 4.5   | 12.36 | 13.24    | 12.54 | 12.55  | 12.71  | 12.13 |
| `text-muted` on `bot-mint-soft`   | 4.5   | 4.99  | 5.76     | 5.10  | 5.36   | 5.58   | 5.80  |
| `bot-mint-ink` on `bot-mint`      | 4.5   | 5.30  | 5.30     | 5.30  | 5.30   | 5.30   | 5.30  |
| `text` on `bot-teal-soft`         | 4.5   | 12.28 | 13.13    | 12.47 | 12.45  | 12.61  | 12.03 |
| `text-muted` on `bot-teal-soft`   | 4.5   | 4.96  | 5.71     | 5.07  | 5.32   | 5.53   | 5.75  |
| `bot-teal-ink` on `bot-teal`      | 4.5   | 5.67  | 5.67     | 5.67  | 5.67   | 5.67   | 5.67  |
| `text` on `bot-sky-soft`          | 4.5   | 12.24 | 13.12    | 12.42 | 12.50  | 12.65  | 12.00 |
| `text-muted` on `bot-sky-soft`    | 4.5   | 4.94  | 5.71     | 5.05  | 5.34   | 5.55   | 5.73  |
| `bot-sky-ink` on `bot-sky`        | 4.5   | 5.80  | 5.80     | 5.80  | 5.80   | 5.80   | 5.80  |
| `text` on `bot-indigo-soft`       | 4.5   | 12.21 | 13.06    | 12.39 | 12.38  | 12.54  | 11.89 |
| `text-muted` on `bot-indigo-soft` | 4.5   | 4.93  | 5.68     | 5.04  | 5.29   | 5.50   | 5.68  |
| `bot-indigo-ink` on `bot-indigo`  | 4.5   | 6.23  | 6.23     | 6.23  | 6.23   | 6.23   | 6.23  |
| `text` on `bot-violet-soft`       | 4.5   | 12.20 | 13.05    | 12.38 | 12.38  | 12.54  | 11.96 |
| `text-muted` on `bot-violet-soft` | 4.5   | 4.93  | 5.67     | 5.04  | 5.29   | 5.50   | 5.72  |
| `bot-violet-ink` on `bot-violet`  | 4.5   | 6.09  | 6.09     | 6.09  | 6.09   | 6.09   | 6.09  |
| `text` on `bot-rose-soft`         | 4.5   | 12.10 | 12.97    | 12.28 | 12.39  | 12.55  | 11.91 |
| `text-muted` on `bot-rose-soft`   | 4.5   | 4.88  | 5.64     | 4.99  | 5.29   | 5.51   | 5.69  |
| `bot-rose-ink` on `bot-rose`      | 4.5   | 5.53  | 5.53     | 5.53  | 5.53   | 5.53   | 5.53  |
| `text` on `bot-slate-soft`        | 4.5   | 12.39 | 13.25    | 12.57 | 12.57  | 12.73  | 12.15 |
| `text-muted` on `bot-slate-soft`  | 4.5   | 5.00  | 5.76     | 5.11  | 5.37   | 5.58   | 5.81  |
| `bot-slate-ink` on `bot-slate`    | 4.5   | 5.88  | 5.88     | 5.88  | 5.88   | 5.88   | 5.88  |

<!-- contrast table: end -->

# Browser tests

Playwright tests with the mock engine. Task T14 wrote the first suite. A stage 2 UI task adds
its own journey test here as a new file, named after the task, and does not edit T14's files.

## Run

```sh
bun run e2e                                  # all of it, under the heavy lock
bun run e2e -- --project=desktop j05         # one journey at 1440 px
```

Results go to `.artifacts/t14/`: the HTML report in `playwright-report/`, end-state
screenshots in `shots/`, axe results in `axe/`, and traces of failed tests in
`test-results/`.

## How it works

- One worker, headless. The browser is the Chromium build cached on this Mac
  (`chromium_headless_shell-1248`). `KIVO_CHROMIUM` points at another one. Nothing is
  downloaded.
- Vite serves the web app on port 47241, as `bun run dev` does.
- Each test starts its own daemon on port 47240 with `KIVOBOT_DEV=1`,
  `KIVOBOT_ENGINES=none`, and a new temporary data folder, so only the mock connections
  exist. The data folder is deleted after the test. A failed test gets the daemon's output
  attached.
- Tests drive the app through the page only. They do not use `?fixtures=1`. One exception:
  the long team board journey in `j20` sets up three bots and sends their messages over a
  second socket the page opens, because it needs several runs at once and one run stopped
  from outside the page. Its checks are still on the page.
- A message with `/mock <scenario>` plays a mock scenario (`hello`, `tools`, `approval`,
  `question`, `long`, `crash`, `rate_limit`, `peer`, `plan`).
- Files end in `.e2e.ts`, so `bun test` does not pick them up.

## Files

| File                | What it covers                                                                   |
| ------------------- | -------------------------------------------------------------------------------- |
| `j01` to `j06`      | J1 to J6. Tagged `@widths`, so they also run at 1000 and 390 px                  |
| `j11-bot-asks-bot`  | J11: Kivo asks Researcher with `team_ask`                                        |
| `j12`, `j13`, `j18` | J12 a routine, J13 memory, J18 appearance                                        |
| `j14-reset`         | J14: `/new`                                                                      |
| `j15-recovery`      | J15: reload mid-stream, an engine crash, a daemon restart mid-run                |
| `j20-team-board`    | J20: the team board. Columns, cards that move, the keyboard, Stop all, Pause all |
| `t17-bot-templates` | J19: a bot from a template. Its own daemon, on the built web app                 |
| `t22-apps`          | J21: the Apps screens. Uses `?fixtures=1&appsFixtures=force`                     |
| `known-bugs`        | Checks for bugs T14 found, now fixed. A new bug goes here with `test.fail`       |
| `security`          | The local access rules of master plan 7.1 against a running daemon               |
| `a11y`              | An axe pass on the main screens. Reports only, unless `KIVO_AXE_STRICT=1`        |
| `waiting`           | Journeys whose features are not on main yet                                      |
| `support/`          | The daemon fixture, ports, and page helpers                                      |

axe-core is not a dependency yet. `a11y` loads `axe.min.js` from an installed `axe-core`, or
from Bun's cache on this Mac, or from `KIVO_AXE`. Without one it skips.

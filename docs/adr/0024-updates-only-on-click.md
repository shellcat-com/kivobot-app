# ADR 0024: KivoBot updates an agent program only when the user clicks Update

Status: proposed, 2026-11-24 (owner decision 3, UI round 3). The lead approves it at merge.

## Decision

- KivoBot may update the agent programs it uses, such as Claude Code, Codex, and OpenCode. This replaces the old rule "KivoBot never updates programs itself".
- An update runs only when the user clicks Update on one program, or Update all. Nothing else starts one: no timer, no bot, no tool, no setting.
- The command is an argument list for `Bun.spawn`. It is never a shell string. A test checks that the update code holds no `sh -c`, `bash -c`, or `shell: true`.
- The command comes from how the program was installed: `npm install -g <package>@latest`, `brew upgrade <formula>`, `brew upgrade --cask <cask>`, `uv tool upgrade <package>`, `pipx upgrade <package>`, or the program's own updater (`<its path> update` and the like). The words are written in the code, not split from a string at run time.
- The installed files must name the package. A path with `node_modules` or `Cellar` in it only says which package manager to ask. KivoBot then reads the `name` in the `package.json` of the package folder above the real file (npm), or the folder under `Cellar` or `Caskroom` (Homebrew), or the tool folder (uv, pipx). The method counts when that name equals the name in KivoBot's table, and for Homebrew when the table lists it as that kind (formula or cask). Otherwise the row shows the manual note and has no Update button. It does not fall back to the program's own updater.
- The names in the table were checked against each vendor's install page and the registry on 2026-11-24. The sources are in `docs/plans/m2/t51-package-names.md`.
- A program's own updater runs the file the program was found at, so that file must be safe to start. KivoBot does not run it when the path or the real file behind it is inside a bot's workspace, the workspace folder, KivoBot's data folder, or a temporary folder. The real file must belong to the user or to root, and no group or other account may write to it.
- An entry on the PATH that is not a full path (`.`, `bin`) is dropped, so `npm` or `brew` is never found in the folder a process happens to start in.
- KivoBot plans again just before the command starts: it reads the program, the install method, the package name, and the file checks again. The command must be the same one the user approved at the click. If anything changed while the update waited, nothing runs and the row says so.
- Never with sudo. KivoBot refuses to run an update while it runs as root, or when any word of the command is `sudo`, `su`, or `doas`. When npm or Homebrew fails on folder permissions (`EACCES`, `permission denied`, `Operation not permitted`), KivoBot shows the command for the user to run in Terminal. It never tries again with more rights.
- Each command runs in its own process group, in the home folder, with stdin closed. Its environment is the one the engines get, with the engines' PATH and plain output (`NO_COLOR=1`, `TERM=dumb`, `HOMEBREW_NO_ENV_HINTS=1`). It never holds the provider values kept in the Keychain or an API-key variable. It also leaves out every variable named `*_ASKPASS`, `AWS_*`, `*_TOKEN`, `*_SECRET`, `*_PASSWORD`, or `*_API_KEY`: no installer here needs one. PATH, HOME, the proxy settings, and the package managers' own settings stay.
- Each program gets 10 minutes. Then its group gets SIGTERM, and SIGKILL 5 seconds later.
- The output goes to the page line by line as it comes, and to `<data>/logs/updates/<date>-<program>.log`, at most 5 MB.
- Update all runs one program at a time, in the dialog's order. Cancel stops the running one and cancels the rest.
- While a program updates, no new session starts on it. From the click until its update ends, a run gate holds queued runs on that program with the reason "Waiting for the {program} update to finish". An update waits for the runs already working on its program, unless the user chooses "Stop them and update". After an update, each bot's idle session on that program closes, so its next run starts the new version.
- The wait for working runs ends after 15 minutes. Then that row is cancelled with the reason, its gate opens, and the next row goes on. A run that never ends cannot hold every later run on its program.
- A helper whose bot run is already working passes the gate while the update still waits. That bot run waits for its helper and the update waits for that bot run, so holding the helper would stop all three. Once the update's command has started, a helper waits like any other run.
- A paired phone may read the rows and ask for a check (`updates.list`, `updates.check`). It may not start or cancel an update (`updates.start`, `updates.cancel`), and it does not get the lines an update prints (`updates.output`). The full log is served on the Mac's own listener only.
- The daily check only reads the newest versions from the package registries. It never installs anything. The user can switch it off in Settings → Updates.

## What stays out

- KivoBot's own update in this dialog. KivoBot updates through the Mac app's own updater (T57), and the dialog's KivoBot row uses that updater in the Mac app. In a browser tab it says that updates come with the Mac app.
- Any update without a click: not on a schedule, not at start, not from a bot.
- Running a command as an administrator in any way.

## Limits

- The same user. Any process that runs as the user can open KivoBot's launch link and get a signed-in session, and so can call `updates.start`. This is the same-user boundary KivoBot already records: it does not defend against the user's own account. An update still runs only a command from the table above, never a command the caller gives.
- A bot runs as the user too. The file checks keep a bot's workspace, the data folder, and temporary folders out, but a bot with Full auto can write elsewhere in the home folder. The checks narrow this; they do not close it.
- Between the last check and the start of the command there is a short gap. A file swapped in that gap is not seen.
- The package name proves which package is installed, not that the registry's copy is good. KivoBot trusts npm and Homebrew to deliver the package the vendor published.
- The Windows and Linux code paths are untested (T55). On Windows the owner and mode check is skipped, because there is no user number to compare.

## Reason

- The owner asked for one-click updates (decision 3, 2026-11-24). Copying a command into Terminal was a step most users skip.
- An argument list cannot be turned into a second command by a path or a package name with `;`, spaces, or quotes in it.
- A program replaced under a working bot can fail in ways that are hard to explain. Waiting for the bot's run, and holding new ones, keeps a run on one version from start to end.

## Rejected

- Running the update command through a shell. It is shorter, but one odd character in a path runs something else.
- Retrying with sudo, or asking for the user's password. KivoBot never holds an administrator's rights.
- Updating automatically after the daily check. The owner chose a click every time.

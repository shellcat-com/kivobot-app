# KivoBot

A local-first app where the user runs a team of AI bots on the agent programs they already have (Claude Code, Codex, OpenCode). Targets macOS, Linux, and Windows desktop (Tauri + Bun daemon + React web UI) and a React Native companion app for iOS and Android.

Roadmap: [docs/plans/v2-cross-platform.md](docs/plans/v2-cross-platform.md). Platform matrix and known gaps: [docs/platforms.md](docs/platforms.md). Visual spec: [DESIGN.md](DESIGN.md). Architecture decisions: `docs/adr/`.

## Rules

- Answer in short, plain English.
- For UI work, `DESIGN.md` is the visual source of truth.
- Never read, copy, log, or store provider credentials. Never sign an engine in or out.
- Never start an engine with a permission-bypass option outside the test that checks Full auto.
- No code, assets, or wording from superbot or Grok Bot. Do not clone T3 Code.
- Never report a result you did not run. Say "not tested" when that is true.
- Record major architecture changes as an ADR in `docs/adr/`.

## Layout

- `apps/daemon` `kivobotd`, the local Bun server (`apps/daemon/src/main.ts`)
- `apps/web` the React web app
- `apps/desktop` the Tauri desktop shell (macOS, Linux, Windows)
- `apps/mobile` the React Native (Expo) companion app (planned in v2)
- `packages/*` one package per concern (`@kivobot/<folder>`)
- `scripts/` `check.ts`, `dev.ts`, `doctor.ts`, `heavy-lock.sh`, `release/`, `reply-quality/`

Package conventions:

- Read `packages/contracts/README.md` before changing or using shared Zod schemas.
- Import a folder inside a package by subpath (`@kivobot/core/runs` resolves to `packages/core/src/runs/index.ts`). Give every new folder an `index.ts`.
- Keep UI copy in one file per feature under `apps/web/src/copy/<feature>.ts`. `en.ts` collects them automatically.
- Keep OS-specific code behind `@kivobot/engine-kit/platform` (daemon/scripts) and `apps/desktop/src-tauri/launcher/src/platform.rs` (desktop).

## Checks

- `bun run check` typecheck (`tsc`), lint (`biome`), and unit/integration tests (`bun test`)
- `bun run e2e` Playwright browser tests against the mock engine
- `git diff --check` whitespace check

## Before committing or handing off

1. Run `bun run check` and `git diff --check`, plus tests that match the change.
2. Read the full diff (`git diff`). Verify security invariants (no credential access, no permission bypass, no leaked secrets).
3. Run `/unslop` over commit messages, docs, comments, and UI copy.
4. Stop any dev servers, watchers, or browsers you started.

## Project skills and workflow packs

Repo-specific skills live in `.agents/skills/` (symlinked at `.claude/skills/`):

- `code-structure` package boundaries (`packages/core` vs mechanics packages)
- `evidence-driven-testing` proof standards and bug-fix workflow
- `unslop` plain-English writing rules

For v2 development on Linux, pair these with two user-level skill packs (see [docs/plans/v2-cross-platform.md](docs/plans/v2-cross-platform.md) for install commands):

- **Addy Osmani's `agent-skills`** (`addyosmani/agent-skills`) for the Spec -> Plan -> Build -> Test -> Review -> Ship lifecycle
- **`pstack`** (`cursor/plugins/pstack`) for execution validation and lean-code discipline

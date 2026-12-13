import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Bot, Item } from "@kivobot/contracts";
import type { Runtime } from "@kivobot/core";
import type { RunRecord } from "@kivobot/core/ports";
import { testRuntime } from "@kivobot/core/testing";
import { CheckpointGit } from "./git";
import { CheckpointService, type CheckpointServiceOptions, REFUSED } from "./service";

// Undo for files (T39) on real folders and real git, in a temp folder. The workspace has its
// own `.git`, which must come out of every step exactly as it went in.

const avatar = { shape: "crane", color: "teal" } as const;

let dir: string;
let workspace: string;
let runtime: Runtime;
let service: CheckpointService;
let bot: Bot;

/** Every file under the folder with a hash of its bytes and its modified time. */
function fingerprint(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (path: string) => {
    for (const name of readdirSync(path)) {
      const full = join(path, name);
      const s = statSync(full);
      if (s.isDirectory()) walk(full);
      else
        out[full.slice(root.length)] =
          `${createHash("sha256").update(readFileSync(full)).digest("hex")}:${s.mtimeMs}`;
    }
  };
  walk(root);
  return out;
}

/** The user's own git, run in the workspace. Only for the test's set-up and checks. */
function userGit(args: string[]): string {
  const r = spawnSync("git", ["-C", workspace, ...args], {
    encoding: "utf8",
    env: {
      PATH: process.env.PATH ?? "/usr/bin:/bin",
      HOME: dir,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Test",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout;
}

function start(limits: CheckpointServiceOptions["limits"] = {}): void {
  service = new CheckpointService({ runtime, dataDir: join(dir, "data"), limits });
  service.start();
  runtime.start();
  const created = runtime.bots.create({ name: "Kivo", avatar, connectionId: "mock-a" });
  bot = { ...created, workspacePath: workspace };
  runtime.store.bots.update(bot);
}

async function run(text: string): Promise<string> {
  const { run } = runtime.orchestrator.send({ botId: bot.id, text, clientId: crypto.randomUUID() });
  await runtime.orchestrator.whenEnded(run.id);
  await service.idle();
  return run.id;
}

function notes(): Array<Extract<Item, { kind: "note" }>> {
  return runtime.store.items
    .history(bot.id, { limit: 200, mainChatOnly: true })
    .items.filter(
      (i): i is Extract<Item, { kind: "note" }> => i.kind === "note" && i.note === "files_changed",
    );
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "kivobot-checkpoints-"));
  workspace = join(dir, "workspace");
  mkdirSync(workspace);
  writeFileSync(join(workspace, "README.md"), "# Demo\n");
  writeFileSync(join(workspace, "old.txt"), "old\n");
  writeFileSync(join(workspace, ".gitignore"), "build/\n");
  mkdirSync(join(workspace, "build"));
  writeFileSync(join(workspace, "build/out.bin"), "ignored");
  userGit(["init", "--quiet"]);
  userGit(["add", "-A"]);
  userGit(["commit", "--quiet", "-m", "start"]);
  runtime = testRuntime({ overrides: { workspaceRoot: join(dir, "workspaces") } }).runtime;
});

afterEach(async () => {
  service.stop();
  await runtime.stop();
  rmSync(dir, { recursive: true, force: true });
});

describe("checkpoints", () => {
  test("undo puts a run's file changes back, redo brings them again, the user's .git is untouched", async () => {
    start();
    const before = fingerprint(join(workspace, ".git"));
    const runId = await run("/mock files");

    // The run made notes/plan.md, edited README.md, and deleted old.txt.
    expect(existsSync(join(workspace, "old.txt"))).toBe(false);
    const [checkpoint, ...others] = service.list(bot.id);
    expect(others).toEqual([]);
    expect(checkpoint).toMatchObject({
      runId,
      kind: "before_run",
      changedFiles: 3,
      skipped: null,
      restoredAt: null,
    });
    const [note] = notes();
    expect(note).toMatchObject({
      runId,
      ref: checkpoint?.id,
      text: "Changed 3 files in the workspace.",
    });

    const preview = await service.preview(checkpoint?.id ?? "");
    expect(preview.total).toBe(3);
    expect([...preview.files].sort((a, b) => (a.path < b.path ? -1 : 1))).toEqual([
      { path: "README.md", change: "revert", stale: false, refused: null },
      { path: "notes/plan.md", change: "remove", stale: false, refused: null },
      { path: "old.txt", change: "restore", stale: false, refused: null },
    ]);

    const undone = await service.restore(checkpoint?.id ?? "");
    expect(undone.restored).toBe(3);
    expect(undone.undo).toMatchObject({ kind: "before_undo", runId, changedFiles: 3 });
    expect(readFileSync(join(workspace, "README.md"), "utf8")).toBe("# Demo\n");
    expect(readFileSync(join(workspace, "old.txt"), "utf8")).toBe("old\n");
    expect(existsSync(join(workspace, "notes"))).toBe(false);
    // Ignored files were never part of it.
    expect(readFileSync(join(workspace, "build/out.bin"), "utf8")).toBe("ignored");
    // The user's own repository sees a clean tree again, and its .git did not change.
    // --no-optional-locks: the check itself must not rewrite the index.
    expect(userGit(["--no-optional-locks", "status", "--porcelain"])).toBe("");
    expect(fingerprint(join(workspace, ".git"))).toEqual(before);
    expect(service.list(bot.id)[1]?.restoredAt).not.toBeNull();
    expect(notes().map((n) => n.text)).toEqual([
      "Changed 3 files in the workspace.",
      "Put back 3 files as they were before this run.",
    ]);

    // Redo: the run's changes come back, and the run's Undo is offered again.
    const redone = await service.restore(undone.undo?.id ?? "");
    expect(redone.restored).toBe(3);
    expect(existsSync(join(workspace, "notes/plan.md"))).toBe(true);
    expect(existsSync(join(workspace, "old.txt"))).toBe(false);
    expect(readFileSync(join(workspace, "README.md"), "utf8")).toContain(
      "Edited by the mock engine.",
    );
    const byId = new Map(service.list(bot.id).map((c) => [c.id, c]));
    expect(byId.get(checkpoint?.id ?? "")?.restoredAt).toBeNull();
    expect(byId.get(undone.undo?.id ?? "")?.restoredAt).not.toBeNull();
    expect(notes()).toHaveLength(2);
    expect(fingerprint(join(workspace, ".git"))).toEqual(before);
  });

  test("undo changes only the files that run changed, not later edits elsewhere", async () => {
    start();
    await run("/mock files write a.txt first");
    const [first] = service.list(bot.id);
    writeFileSync(join(workspace, "mine.txt"), "the user's own file\n");
    const preview = await service.preview(first?.id ?? "");
    expect(preview.files).toEqual([
      { path: "a.txt", change: "remove", stale: false, refused: null },
    ]);
    await service.restore(first?.id ?? "");
    expect(existsSync(join(workspace, "a.txt"))).toBe(false);
    expect(readFileSync(join(workspace, "mine.txt"), "utf8")).toBe("the user's own file\n");
  });

  test("a run that changes nothing gets a checkpoint but no note", async () => {
    start();
    await run("/mock hello");
    expect(service.list(bot.id)[0]).toMatchObject({ changedFiles: 0, skipped: null });
    expect(notes()).toEqual([]);
  });

  test("a folder with too many files, or too many bytes, is skipped and the run's note says so", async () => {
    start({ files: 3 });
    for (let i = 0; i < 5; i++) writeFileSync(join(workspace, `f${i}.txt`), `${i}`);
    await run("/mock files");
    const [skipped] = service.list(bot.id);
    expect(skipped?.skipped).toBe("The folder holds more than 3 files.");
    expect(skipped?.changedFiles).toBeNull();
    // The run edited files, so its note says plainly that undo is off and why.
    expect(notes().map((n) => n.text)).toEqual([
      "Undo isn't available for this run. The folder holds more than 3 files.",
    ]);
    await expect(service.preview(skipped?.id ?? "")).rejects.toThrow("more than 3 files");

    service.stop();
    service = new CheckpointService({
      runtime,
      dataDir: join(dir, "data2"),
      limits: { bytes: 64 },
    });
    service.start();
    writeFileSync(join(workspace, "big.bin"), "x".repeat(200));
    await run("/mock hello");
    expect(service.list(bot.id)[0]?.skipped).toBe("The folder holds more than 0 MB.");
  });

  test("only the newest checkpoints are kept", async () => {
    start({ keep: 3 });
    for (let i = 0; i < 5; i++) await run(`/mock files write f${i}.txt ${i}`);
    const list = service.list(bot.id);
    expect(list).toHaveLength(3);
    // The note of a dropped checkpoint stays; its checkpoint is gone.
    const kept = new Set(list.map((c) => c.id));
    expect(notes().filter((n) => !kept.has(n.ref ?? ""))).toHaveLength(2);
    await expect(service.preview(notes()[0]?.ref ?? "")).rejects.toThrow("no longer kept");
    // The newest still undoes.
    expect((await service.restore(list[0]?.id ?? "")).restored).toBe(1);
    expect(existsSync(join(workspace, "f4.txt"))).toBe(false);
  });

  test("a bot that is working cannot be restored", async () => {
    start();
    await run("/mock files");
    const [checkpoint] = service.list(bot.id);
    const { run: busy } = runtime.orchestrator.send({
      botId: bot.id,
      text: "/mock long",
      clientId: crypto.randomUUID(),
    });
    await expect(service.restore(checkpoint?.id ?? "")).rejects.toThrow("Kivo is working");
    runtime.orchestrator.stopRun(busy.id);
    await runtime.orchestrator.whenEnded(busy.id);
    await service.idle();
  });
});

// ---- safety (the review round) ----

let manual = 0;

/** A run done by the test itself: checkpoint, the change, then the count at its end. */
async function manualRun(change: () => void): Promise<string> {
  const runId = `manual-run-${++manual}`;
  await service.beforeRun({ id: runId } as RunRecord, bot);
  change();
  service.afterRun(runId, bot.id);
  await service.idle();
  return runId;
}

function checkpointOf(runId: string): string {
  const found = service.list(bot.id).find((c) => c.runId === runId && c.kind === "before_run");
  if (!found) throw new Error("no checkpoint");
  return found.id;
}

describe("undo never reaches outside the workspace or removes the user's files", () => {
  test("a folder on the way that became a link is left alone, and nothing outside goes", async () => {
    start();
    mkdirSync(join(workspace, "p"));
    writeFileSync(join(workspace, "p/q"), "v1\n");
    const runId = await manualRun(() => writeFileSync(join(workspace, "p/q"), "v2\n"));
    // p becomes a link to a folder outside the workspace, where q is a folder of its own.
    const outside = join(dir, "outside");
    mkdirSync(join(outside, "q"), { recursive: true });
    writeFileSync(join(outside, "q/keep.txt"), "not yours\n");
    rmSync(join(workspace, "p"), { recursive: true });
    symlinkSync(outside, join(workspace, "p"));

    const preview = await service.preview(checkpointOf(runId));
    expect(preview.files).toEqual([
      { path: "p/q", change: "restore", stale: true, refused: REFUSED.link },
    ]);
    const result = await service.restore(checkpointOf(runId), ["p/q"]);
    expect(result).toMatchObject({ restored: 0, left: 1, undo: null });
    expect(readFileSync(join(outside, "q/keep.txt"), "utf8")).toBe("not yours\n");
    expect(lstatSync(join(workspace, "p")).isSymbolicLink()).toBe(true);
  });

  test("a folder the run made stays when the user put files in it", async () => {
    start();
    writeFileSync(join(workspace, "X"), "a file\n");
    const runId = await manualRun(() => {
      unlinkSync(join(workspace, "X"));
      mkdirSync(join(workspace, "X"));
      writeFileSync(join(workspace, "X/a.md"), "the run's file\n");
    });
    writeFileSync(join(workspace, "X/.env"), "SECRET=1\n");
    writeFileSync(join(workspace, "X/notes.md"), "mine\n");

    const preview = await service.preview(checkpointOf(runId));
    const byPath = Object.fromEntries(preview.files.map((f) => [f.path, f]));
    expect(byPath.X).toMatchObject({ change: "restore", refused: REFUSED.folderWithOthers });
    expect(byPath["X/a.md"]).toMatchObject({ change: "remove", refused: null });
    const result = await service.restore(checkpointOf(runId));
    expect(result).toMatchObject({ restored: 1, left: 1 });
    expect(existsSync(join(workspace, "X/a.md"))).toBe(false);
    expect(readFileSync(join(workspace, "X/.env"), "utf8")).toBe("SECRET=1\n");
    expect(readFileSync(join(workspace, "X/notes.md"), "utf8")).toBe("mine\n");
  });

  test("the same folder with only the run's files in it goes, and the file comes back", async () => {
    start();
    writeFileSync(join(workspace, "X"), "a file\n");
    const runId = await manualRun(() => {
      unlinkSync(join(workspace, "X"));
      mkdirSync(join(workspace, "X/deep"), { recursive: true });
      writeFileSync(join(workspace, "X/deep/a.md"), "the run's file\n");
    });
    expect((await service.restore(checkpointOf(runId))).restored).toBe(2);
    expect(readFileSync(join(workspace, "X"), "utf8")).toBe("a file\n");
  });

  test("a file changed again since the run stays unless ticked", async () => {
    start();
    const runId = await manualRun(() => {
      writeFileSync(join(workspace, "a.txt"), "run\n");
      writeFileSync(join(workspace, "b.txt"), "run\n");
    });
    writeFileSync(join(workspace, "a.txt"), "my later edit\n");
    const preview = await service.preview(checkpointOf(runId));
    expect([...preview.files].sort((x, y) => (x.path < y.path ? -1 : 1))).toEqual([
      { path: "a.txt", change: "remove", stale: true, refused: null },
      { path: "b.txt", change: "remove", stale: false, refused: null },
    ]);
    expect(await service.restore(checkpointOf(runId))).toMatchObject({ restored: 1, left: 1 });
    expect(readFileSync(join(workspace, "a.txt"), "utf8")).toBe("my later edit\n");
    expect(existsSync(join(workspace, "b.txt"))).toBe(false);
    expect(notes().at(-1)?.text).toBe(
      "Put back 1 file as they were before this run. 1 file left as it is.",
    );
    // Ticked, the later edit is replaced too.
    expect(await service.restore(checkpointOf(runId), ["a.txt"])).toMatchObject({
      restored: 1,
      left: 0,
    });
    expect(existsSync(join(workspace, "a.txt"))).toBe(false);
  });

  test("a run never counted is not undone as a whole folder; a restart counts it at its end", async () => {
    start();
    const runId = `restart-run`;
    await service.beforeRun({ id: runId } as RunRecord, bot);
    writeFileSync(join(workspace, "c.txt"), "made while KivoBot stopped\n");
    // A new service on the same data, as after a restart, before the run is marked ended.
    service.stop();
    service = new CheckpointService({ runtime, dataDir: join(dir, "data") });
    service.start();
    await expect(service.preview(checkpointOf(runId))).rejects.toThrow("never counted");
    // Recovery marks the run ended: the saved list still knows its checkpoint.
    service.afterRun(runId, bot.id);
    await service.idle();
    const preview = await service.preview(checkpointOf(runId));
    expect(preview.files.map((f) => f.path)).toEqual(["c.txt"]);
  });

  test("a run that started without waiting gets no checkpoint, and the reason", async () => {
    start();
    const abort = new AbortController();
    abort.abort("timeout");
    await service.beforeRun({ id: "slow-run" } as RunRecord, bot, abort.signal);
    expect(service.list(bot.id)[0]).toMatchObject({
      runId: "slow-run",
      skipped: "Making the copy took longer than 30 seconds, so the run started without it.",
    });
  });
});

describe("git stays isolated and byte for byte", () => {
  test("a filter and line endings from the workspace or the user's git config never apply", async () => {
    // A global config whose required filter always fails, as a broken LFS setup would.
    const home = join(dir, "home");
    mkdirSync(home);
    writeFileSync(
      join(home, ".gitconfig"),
      '[filter "boom"]\n\tclean = false\n\tsmudge = false\n\trequired = true\n[core]\n\tautocrlf = true\n',
    );
    const saved = { HOME: process.env.HOME, XDG: process.env.XDG_CONFIG_HOME };
    process.env.HOME = home;
    process.env.XDG_CONFIG_HOME = join(home, ".config");
    try {
      start();
      writeFileSync(join(workspace, ".gitattributes"), "* filter=boom eol=crlf\n");
      writeFileSync(join(workspace, "f.txt"), "line1\nline2\n");
      const runId = await manualRun(() => writeFileSync(join(workspace, "f.txt"), "changed\n"));
      const record = service.list(bot.id).find((c) => c.runId === runId);
      expect(record?.skipped).toBeNull();
      expect(record?.changedFiles).toBe(1);
      await service.restore(checkpointOf(runId));
      expect(readFileSync(join(workspace, "f.txt"), "utf8")).toBe("line1\nline2\n");
      expect(
        readFileSync(join(dir, "data/checkpoints", bot.id, "repo.git/info/attributes"), "utf8"),
      ).toContain("* -filter -text -eol -ident -working-tree-encoding");
    } finally {
      process.env.HOME = saved.HOME;
      if (saved.XDG === undefined) delete process.env.XDG_CONFIG_HOME;
      else process.env.XDG_CONFIG_HOME = saved.XDG;
    }
  });

  test("a lock file left by a killed git is cleared before the next step", async () => {
    start();
    await manualRun(() => writeFileSync(join(workspace, "a.txt"), "1\n"));
    const git = new CheckpointGit(join(dir, "data/checkpoints", bot.id, "repo.git"));
    writeFileSync(`${git.indexFor(workspace)}.lock`, "");
    const runId = await manualRun(() => writeFileSync(join(workspace, "a.txt"), "2\n"));
    expect(service.list(bot.id).find((c) => c.runId === runId)?.skipped).toBeNull();
    expect(existsSync(`${git.indexFor(workspace)}.lock`)).toBe(false);
  });
});

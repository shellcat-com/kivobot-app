import {
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { lstat } from "node:fs/promises";
import { dirname, join, resolve, sep } from "node:path";
import {
  type Bot,
  type Checkpoint,
  type CheckpointKind,
  type FileChange,
  type Item,
  type ToolKind,
  UNDO_LIMITS,
} from "@kivobot/contracts";
import type { Runtime } from "@kivobot/core";
import { CoreError } from "@kivobot/core/errors";
import { newId } from "@kivobot/core/ids";
import type { RunRecord } from "@kivobot/core/ports";
import { ACTIVE_STATUSES, ENDED_STATUSES, makeNote } from "@kivobot/core/runs";
import { tildePath } from "../config";
import { CheckpointGit, ensureDir, parseRawDiff, type TreeChange } from "./git";

// Undo for files (M2, T39). Before each of a bot's own runs, a copy of its workspace goes into
// a hidden git repository under `<data>/checkpoints/<botId>/repo.git`, named with
// `--git-dir` and `--work-tree`, so the workspace's own `.git` is never touched. When the run
// ends, the files it changed are counted and a `files_changed` note offers Undo. Undo saves
// the current files first, so it can be redone. The last 50 checkpoints of each bot are kept.

/** What is kept for one checkpoint, in `<data>/checkpoints/<botId>/checkpoints.json`. */
export interface CheckpointRecord {
  id: string;
  botId: string;
  runId: string | null;
  kind: CheckpointKind;
  createdAt: string;
  /** The full path of the workspace folder. */
  workspacePath: string;
  commit: string | null;
  tree: string | null;
  /** The files when the run ended (before_run) or right after the undo (before_undo). */
  afterTree: string | null;
  /** The paths the run or the undo changed. null: never counted, so undo is off. */
  changedPaths: string[] | null;
  changedFiles: number | null;
  skipped: string | null;
  restoredAt: string | null;
  /** For before_undo: the checkpoint whose undo it was taken before. */
  restoreOf: string | null;
  /** The `files_changed` note that offers Undo or Redo for it. */
  noteId: string | null;
}

export interface CheckpointLimits {
  files: number;
  bytes: number;
  keep: number;
}

export interface CheckpointServiceOptions {
  runtime: Runtime;
  dataDir: string;
  /** For tests. Defaults to `UNDO_LIMITS`. */
  limits?: Partial<CheckpointLimits>;
  /** The git program. Default `git` on the PATH. */
  gitBinary?: string;
}

/** One file of a plan: the change, and whether it may go ahead. */
export type PlannedChange = FileChange & { mode: string };

export interface RestorePlan {
  checkpoint: CheckpointRecord;
  changes: PlannedChange[];
}

const GC_EVERY_MS = 60 * 60 * 1000;
/** Paths kept per checkpoint: every file a checkpoint may hold, and some room. */
const MAX_PATHS = UNDO_LIMITS.checkpointFiles + 1_000;
/** Listing the files of a workspace gives up after this long. */
const LIST_TIMEOUT_MS = 60_000;
/** Tool kinds that may change files. A skipped checkpoint gets a note only after one of these. */
const CHANGING_TOOLS: readonly ToolKind[] = [
  "shell",
  "file_edit",
  "file_write",
  "subagent",
  "other",
];

export const REFUSED = {
  link: "A folder on the way is now a link, so this file is left alone.",
  fileInTheWay: "A file now sits where its folder was, so this file is left alone.",
  folderWithOthers: "A folder is here now with files the run did not make, so it is left alone.",
  folderNow: "This is a folder now, so it is left alone.",
} as const;

export class CheckpointService {
  private readonly lists = new Map<string, CheckpointRecord[]>();
  private readonly queues = new Map<string, Promise<unknown>>();
  private readonly lastGc = new Map<string, number>();
  private readonly limits: CheckpointLimits;
  private readonly runtime: Runtime;
  private readonly root: string;
  private readonly gitBinary: string;
  private detach: Array<() => void> = [];

  constructor(options: CheckpointServiceOptions) {
    this.runtime = options.runtime;
    this.root = join(options.dataDir, "checkpoints");
    this.gitBinary = options.gitBinary ?? "git";
    this.limits = {
      files: options.limits?.files ?? UNDO_LIMITS.checkpointFiles,
      bytes: options.limits?.bytes ?? UNDO_LIMITS.checkpointBytes,
      keep: options.limits?.keep ?? UNDO_LIMITS.checkpointsPerBot,
    };
  }

  /** Takes a checkpoint before each of a bot's own runs and counts its changes after. */
  start(): void {
    if (this.detach.length > 0) return;
    const { orchestrator, hub } = this.runtime;
    this.detach.push(
      orchestrator.addStartHook((run, bot, signal) => this.beforeRun(run, bot, signal)),
    );
    this.detach.push(
      hub.subscribe({
        event: (_seq, event) => {
          if (event.type === "run.updated" && ENDED_STATUSES.includes(event.run.status))
            this.afterRun(event.run.id, event.run.botId);
          else if (event.type === "bot.deleted") this.removeBot(event.botId);
        },
      }),
    );
  }

  stop(): void {
    for (const off of this.detach) off();
    this.detach = [];
  }

  /** Resolves when every queued step of every bot is done. For tests and shutdown. */
  async idle(): Promise<void> {
    for (;;) {
      const pending = [...this.queues.values()];
      if (pending.length === 0) return;
      await Promise.allSettled(pending);
    }
  }

  // ---- reading ----

  list(botId: string): Checkpoint[] {
    return [...this.records(botId)].reverse().map(toCheckpoint);
  }

  find(id: string): CheckpointRecord | null {
    for (const bot of this.runtime.store.bots.list()) {
      const found = this.records(bot.id).find((c) => c.id === id);
      if (found) return found;
    }
    return null;
  }

  /** What putting the checkpoint back would change now, file by file. */
  async preview(
    id: string,
  ): Promise<{ checkpoint: Checkpoint; files: FileChange[]; total: number }> {
    const record = this.mustFind(id);
    return this.enqueue(record.botId, async () => {
      const plan = await this.plan(record);
      return {
        checkpoint: toCheckpoint(plan.checkpoint),
        files: plan.changes
          .slice(0, UNDO_LIMITS.previewFiles)
          .map(({ path, change, stale, refused }) => ({ path, change, stale, refused })),
        total: plan.changes.length,
      };
    });
  }

  // ---- runs ----

  /**
   * The start hook: a checkpoint of the bot's workspace before its run opens the engine. When
   * the run stops waiting (30 seconds, or Stop), git is stopped and the checkpoint is marked
   * skipped, since the run may already be changing files.
   */
  beforeRun(run: RunRecord, bot: Bot, signal?: AbortSignal): Promise<void> {
    return this.enqueue(bot.id, async () => {
      if (signal?.aborted) {
        this.addSkipped(bot.id, bot.workspacePath, run.id, abortReason(signal));
        return;
      }
      await this.take(bot.id, bot.workspacePath, "before_run", run.id, signal);
    });
  }

  /**
   * A run ended: count the files it changed, and offer Undo when there are any. Found from the
   * saved list, so a run cut off by a restart is counted when it is marked as ended.
   */
  afterRun(runId: string, botId: string): void {
    const record = this.records(botId).find((c) => c.runId === runId && c.kind === "before_run");
    if (!record || record.changedFiles !== null || record.noteId !== null) return;
    void this.enqueue(botId, async () => {
      if (record.changedFiles !== null || record.noteId !== null) return;
      if (!record.tree) {
        // No copy: say so, when the run may have changed files.
        if (record.skipped !== null && this.mayHaveChangedFiles(botId, runId)) {
          record.noteId = this.addNote(record, runId, {
            text: `Undo isn't available for this run. ${record.skipped}`,
          });
          this.save(botId);
        }
        return;
      }
      const git = await this.git(botId);
      const after = await this.snapshot(git, record.workspacePath);
      const changes = (await this.diff(git, record.tree, after)).filter(notNested);
      record.afterTree = after;
      record.changedFiles = changes.length;
      record.changedPaths = changes.length <= MAX_PATHS ? changes.map((c) => c.path) : null;
      if (changes.length > 0)
        record.noteId = this.addNote(record, runId, {
          text: `Changed ${count(changes.length)} in the workspace.`,
        });
      this.save(botId);
    }).catch((error) => {
      this.runtime.log.warn("checkpoints.after_run_failed", { runId, message: String(error) });
    });
  }

  private mayHaveChangedFiles(botId: string, runId: string): boolean {
    const page = this.runtime.store.items.history(botId, { limit: 200, mainChatOnly: false });
    return page.items.some(
      (i) => i.runId === runId && i.kind === "tool_call" && CHANGING_TOOLS.includes(i.toolKind),
    );
  }

  // ---- restoring ----

  /**
   * Puts a checkpoint's files back. The files as they are now are saved first, as a
   * `before_undo` checkpoint, so this can be redone. Files changed since the run stay unless
   * named in `include`; refused files always stay. Throws a CoreError the RPC passes on.
   */
  async restore(
    id: string,
    include: readonly string[] = [],
  ): Promise<{ restored: number; left: number; undo: Checkpoint | null }> {
    const record = this.mustFind(id);
    const busy = this.runtime.store.runs
      .listByStatus(["queued", ...ACTIVE_STATUSES])
      .some((r) => r.botId === record.botId);
    if (busy) {
      const bot = this.runtime.store.bots.get(record.botId);
      throw new CoreError(
        "conflict",
        `${bot?.name ?? "This bot"} is working. Stop it first, then undo.`,
      );
    }
    const ticked = new Set(include);
    return this.enqueue(record.botId, async () => {
      const plan = await this.plan(record);
      if (plan.changes.length === 0) {
        this.markRestored(record, record.kind === "before_undo");
        return { restored: 0, left: 0, undo: null };
      }
      const chosen = plan.changes.filter(
        (c) => c.refused === null && (!c.stale || ticked.has(c.path)),
      );
      const leftBefore = plan.changes.length - chosen.length;
      if (chosen.length === 0) return { restored: 0, left: leftBefore, undo: null };
      const before = await this.take(
        record.botId,
        record.workspacePath,
        "before_undo",
        record.runId,
      );
      if (before.commit === null) {
        throw new CoreError(
          "invalid",
          `Could not save the files as they are now, so nothing was changed. ${before.skipped ?? ""}`.trim(),
        );
      }
      // Saved before any file changes, so a crash halfway still knows what this undo touched.
      before.restoreOf = record.id;
      before.changedPaths = chosen.map((c) => c.path);
      before.changedFiles = chosen.length;
      this.save(record.botId);
      const git = await this.git(record.botId);
      const done = await this.apply(git, record, chosen);
      before.afterTree = await this.snapshot(git, record.workspacePath);
      const left = leftBefore + (chosen.length - done);
      // An undo of a run gets its own note with Redo. A redo puts the run's Undo back.
      if (record.kind === "before_run") {
        const kept =
          left > 0 ? ` ${count(left)} left as ${left === 1 ? "it is" : "they are"}.` : "";
        before.noteId = this.addNote(before, record.runId, {
          text: `Put back ${count(done)} as they were before this run.${kept}`,
        });
      }
      this.markRestored(record, record.kind === "before_undo");
      this.save(record.botId);
      return { restored: done, left, undo: toCheckpoint(before) };
    });
  }

  private markRestored(record: CheckpointRecord, redo: boolean): void {
    const now = new Date(this.runtime.clock.now()).toISOString();
    record.restoredAt = now;
    const touched = [record];
    if (redo && record.restoreOf) {
      const source = this.records(record.botId).find((c) => c.id === record.restoreOf);
      if (source) {
        source.restoredAt = null;
        touched.push(source);
      }
    }
    this.save(record.botId);
    this.touchNotes(touched);
  }

  /**
   * The files that differ between the workspace now and the checkpoint, limited to the paths
   * the run (or the undo) changed. Each is marked `stale` when it changed again after, and
   * `refused` when changing it could reach outside the workspace or remove the user's files.
   */
  private async plan(record: CheckpointRecord): Promise<RestorePlan> {
    if (!record.tree) {
      throw new CoreError("invalid", record.skipped ?? "This checkpoint holds no files.");
    }
    if (record.changedPaths === null || record.afterTree === null) {
      throw new CoreError(
        "invalid",
        "The files this run changed were never counted, so undo is off for it.",
      );
    }
    const root = resolve(record.workspacePath);
    if (!isFolder(root)) throw new CoreError("not_found", "The workspace folder is gone.");
    const git = await this.git(record.botId);
    const now = await this.snapshot(git, root);
    const only = new Set(record.changedPaths);
    const stale = new Set((await this.diff(git, record.afterTree, now)).map((c) => c.path));
    const found = (await this.diff(git, now, record.tree))
      .filter(notNested)
      .filter((c) => only.has(c.path));
    const changes: PlannedChange[] = found.map((c) => ({
      path: c.path,
      change: changeOf(c),
      stale: stale.has(c.path),
      refused: null,
      mode: c.mode,
    }));
    const removals = new Set(changes.filter((c) => c.change === "remove").map((c) => c.path));
    for (const c of changes) c.refused = refusal(root, c, removals);
    // A removal whose own check failed no longer empties a folder for another file.
    for (const c of changes) if (c.refused !== null) removals.delete(c.path);
    for (const c of changes) if (c.refused === null) c.refused = refusal(root, c, removals);
    return { checkpoint: record, changes };
  }

  /**
   * Makes the chosen files match the checkpoint. Each path is checked again just before it is
   * touched. Files are removed one by one, folders only when empty: nothing is ever removed
   * with its contents. Returns how many files changed.
   */
  private async apply(
    git: CheckpointGit,
    record: CheckpointRecord,
    changes: PlannedChange[],
  ): Promise<number> {
    const root = resolve(record.workspacePath);
    let done = 0;
    for (const c of changes) {
      if (c.change !== "remove" || !parentsSafe(root, c.path)) continue;
      const full = join(root, c.path);
      try {
        if (lstatSync(full).isDirectory()) continue;
        unlinkSync(full);
        done += 1;
      } catch {
        // Gone already.
        done += 1;
      }
      removeEmptyParents(dirname(full), root);
    }
    const write: string[] = [];
    for (const c of changes) {
      if (c.change === "remove" || !parentsSafe(root, c.path)) continue;
      const full = join(root, c.path);
      try {
        // A folder in the way goes only when it is empty.
        if (lstatSync(full).isDirectory()) rmdirSync(full);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "ENOENT") continue;
      }
      write.push(c.path);
    }
    if (write.length === 0) return done;
    await git.run(root, ["read-tree", record.tree as string]);
    await git.run(root, ["checkout-index", "-f", "-z", "--stdin"], {
      input: `${write.join("\0")}\0`,
    });
    return done + write.length;
  }

  // ---- taking checkpoints ----

  private newRecord(
    botId: string,
    workspacePath: string,
    kind: CheckpointKind,
    runId: string | null,
  ): CheckpointRecord {
    const now = this.runtime.clock.now();
    return {
      id: newId(now),
      botId,
      runId,
      kind,
      createdAt: new Date(now).toISOString(),
      workspacePath: resolve(workspacePath),
      commit: null,
      tree: null,
      afterTree: null,
      changedPaths: null,
      changedFiles: null,
      skipped: null,
      restoredAt: null,
      restoreOf: null,
      noteId: null,
    };
  }

  /** A checkpoint that holds nothing, with the reason. */
  private addSkipped(botId: string, workspacePath: string, runId: string, reason: string): void {
    const record = this.newRecord(botId, workspacePath, "before_run", runId);
    record.skipped = reason;
    this.runtime.log.info("checkpoints.skipped", { botId, reason });
    this.records(botId).push(record);
    this.save(botId);
  }

  private async take(
    botId: string,
    workspacePath: string,
    kind: CheckpointKind,
    runId: string | null,
    signal?: AbortSignal,
  ): Promise<CheckpointRecord> {
    const record = this.newRecord(botId, workspacePath, kind, runId);
    try {
      record.skipped = await this.tooBig(botId, record.workspacePath, signal);
      if (record.skipped === null) {
        const git = await this.git(botId);
        record.tree = await this.snapshot(git, record.workspacePath, signal);
        const commit = await git.run(
          null,
          ["commit-tree", record.tree, "-m", `${kind} ${runId ?? ""}`.trim()],
          signal ? { signal } : {},
        );
        record.commit = commit.stdout.toString("utf8").trim();
        await git.run(null, ["update-ref", `refs/kivobot/${record.id}`, record.commit]);
      }
    } catch (error) {
      record.tree = null;
      record.commit = null;
      record.skipped =
        (error as NodeJS.ErrnoException).code === "ENOENT"
          ? "Git was not found on this Mac."
          : "The copy could not be made.";
      this.runtime.log.warn("checkpoints.take_failed", { botId, message: String(error) });
    }
    if (signal?.aborted) {
      // The run went on without waiting: a copy made now may hold the run's own changes.
      if (record.commit !== null) {
        const git = await this.git(botId);
        await git.run(null, ["update-ref", "-d", `refs/kivobot/${record.id}`]).catch(() => {});
      }
      record.tree = null;
      record.commit = null;
      record.skipped = abortReason(signal);
    }
    if (record.skipped !== null)
      this.runtime.log.info("checkpoints.skipped", { botId, reason: record.skipped });
    const list = this.records(botId);
    list.push(record);
    await this.trim(botId, list);
    this.save(botId);
    return record;
  }

  /** Why the folder gets no checkpoint, or null when it may have one. */
  private async tooBig(
    botId: string,
    workspacePath: string,
    signal?: AbortSignal,
  ): Promise<string | null> {
    try {
      if (!statSync(workspacePath).isDirectory()) return "The workspace is not a folder.";
    } catch {
      return "The workspace folder does not exist yet.";
    }
    const git = await this.git(botId);
    let listed: { files: string[]; over: boolean };
    try {
      listed = await git.listFiles(workspacePath, this.limits.files, {
        timeoutMs: LIST_TIMEOUT_MS,
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") throw error;
      return "Listing the folder's files took too long.";
    }
    if (listed.over) {
      return `The folder holds more than ${this.limits.files.toLocaleString("en-US")} files.`;
    }
    let bytes = 0;
    const files = listed.files;
    for (let i = 0; i < files.length; i += 256) {
      const sizes = await Promise.all(
        files.slice(i, i + 256).map((f) =>
          lstat(join(workspacePath, f)).then(
            (s) => (s.isFile() ? s.size : 0),
            () => 0,
          ),
        ),
      );
      for (const size of sizes) bytes += size;
      if (bytes > this.limits.bytes)
        return `The folder holds more than ${gigabytes(this.limits.bytes)}.`;
    }
    return null;
  }

  /**
   * Stages every file of the work tree and returns its tree id. When the index names objects
   * that are gone, it is dropped and the files are read again once.
   */
  private async snapshot(
    git: CheckpointGit,
    workTree: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const options = signal ? { signal } : {};
    const once = async () => {
      await git.run(workTree, ["add", "-A", "--ignore-errors", "--", "."], {
        okCodes: [0, 1],
        ...options,
      });
      const tree = await git.run(workTree, ["write-tree"], options);
      return tree.stdout.toString("utf8").trim();
    };
    try {
      return await once();
    } catch (error) {
      if (signal?.aborted || (error as NodeJS.ErrnoException).code === "ENOENT") throw error;
      git.dropIndex(workTree);
      return once();
    }
  }

  private async diff(git: CheckpointGit, from: string, to: string): Promise<TreeChange[]> {
    if (from === to) return [];
    const r = await git.run(null, ["diff-tree", "-r", "-z", "--no-renames", "--raw", from, to]);
    return parseRawDiff(r.stdout);
  }

  /** Keeps the newest checkpoints. Git cleans up their objects on its own, once an hour at most. */
  private async trim(botId: string, list: CheckpointRecord[]): Promise<void> {
    if (list.length <= this.limits.keep) return;
    const gone = list.splice(0, list.length - this.limits.keep);
    const git = await this.git(botId);
    for (const record of gone) {
      if (record.commit === null) continue;
      await git
        .run(null, ["update-ref", "-d", `refs/kivobot/${record.id}`])
        .catch((error) =>
          this.runtime.log.warn("checkpoints.trim_failed", { botId, message: String(error) }),
        );
      if (record.noteId) this.touchNotes([record]);
    }
    const now = this.runtime.clock.now();
    if (now - (this.lastGc.get(botId) ?? 0) < GC_EVERY_MS) return;
    this.lastGc.set(botId, now);
    // Git's own rules: it packs and prunes only when there is enough to do, and keeps loose
    // objects for two weeks, so an index never names an object that is gone.
    await git
      .run(null, ["-c", "gc.auto=6700", "-c", "gc.autoDetach=false", "gc", "--auto", "--quiet"])
      .catch((error) =>
        this.runtime.log.warn("checkpoints.gc_failed", { botId, message: String(error) }),
      );
  }

  // ---- notes ----

  private addNote(
    record: CheckpointRecord,
    runId: string | null,
    words: { text: string },
  ): string | null {
    const { store, hub, orchestrator } = this.runtime;
    if (!store.bots.get(record.botId)) return null;
    const session = store.sessions.current(record.botId, "bot");
    const note = makeNote(
      "files_changed",
      words.text,
      { botId: record.botId, runId, sessionId: session?.id ?? null },
      orchestrator.itemTime(record.botId, true),
      record.id,
    );
    hub.commit((emit) => {
      store.items.insert(note);
      emit({ type: "item.added", item: note });
    });
    return note.id;
  }

  /** Tells every page that the notes of these checkpoints changed state. */
  private touchNotes(records: CheckpointRecord[]): void {
    const { store, hub, clock } = this.runtime;
    const at = new Date(clock.now()).toISOString();
    const notes: Item[] = [];
    for (const record of records) {
      if (!record.noteId) continue;
      const item = store.items.get(record.noteId);
      if (item) notes.push({ ...item, updatedAt: at });
    }
    if (notes.length === 0) return;
    hub.commit((emit) => {
      for (const item of notes) {
        store.items.update(item);
        emit({ type: "item.updated", item });
      }
    });
  }

  // ---- storage ----

  private dir(botId: string): string {
    if (!/^[A-Za-z0-9_-]+$/.test(botId)) throw new Error("not a bot id");
    return join(this.root, botId);
  }

  private async git(botId: string): Promise<CheckpointGit> {
    const git = new CheckpointGit(join(this.dir(botId), "repo.git"), this.gitBinary);
    await git.ensure();
    return git;
  }

  private records(botId: string): CheckpointRecord[] {
    const cached = this.lists.get(botId);
    if (cached) return cached;
    let list: CheckpointRecord[] = [];
    try {
      const file = join(this.dir(botId), "checkpoints.json");
      if (existsSync(file)) list = JSON.parse(readFileSync(file, "utf8")) as CheckpointRecord[];
    } catch (error) {
      this.runtime.log.warn("checkpoints.load_failed", { botId, message: String(error) });
    }
    this.lists.set(botId, list);
    return list;
  }

  private save(botId: string): void {
    try {
      const dir = this.dir(botId);
      ensureDir(dir);
      const file = join(dir, "checkpoints.json");
      writeFileSync(`${file}.tmp`, JSON.stringify(this.records(botId), null, 1));
      renameSync(`${file}.tmp`, file);
    } catch (error) {
      this.runtime.log.warn("checkpoints.save_failed", { botId, message: String(error) });
    }
  }

  private removeBot(botId: string): void {
    void this.enqueue(botId, async () => {
      this.lists.delete(botId);
      rmSync(this.dir(botId), { recursive: true, force: true });
    }).catch((error) =>
      this.runtime.log.warn("checkpoints.remove_failed", { botId, message: String(error) }),
    );
  }

  private mustFind(id: string): CheckpointRecord {
    const record = this.find(id);
    if (!record) throw new CoreError("not_found", "That checkpoint is no longer kept.");
    return record;
  }

  /**
   * One step at a time per bot: a checkpoint, a count, or an undo. Each starts by removing
   * lock files a killed git may have left.
   */
  private enqueue<T>(botId: string, work: () => Promise<T>): Promise<T> {
    const step = () => {
      try {
        new CheckpointGit(join(this.dir(botId), "repo.git"), this.gitBinary).clearLocks();
      } catch (error) {
        this.runtime.log.warn("checkpoints.locks_failed", { botId, message: String(error) });
      }
      return work();
    };
    const previous = this.queues.get(botId) ?? Promise.resolve();
    const next = previous.then(step, step);
    const settled = next.then(
      () => {},
      () => {},
    );
    this.queues.set(botId, settled);
    void settled.then(() => {
      if (this.queues.get(botId) === settled) this.queues.delete(botId);
    });
    return next;
  }
}

function toCheckpoint(record: CheckpointRecord): Checkpoint {
  return {
    id: record.id,
    botId: record.botId,
    runId: record.runId,
    kind: record.kind,
    createdAt: record.createdAt,
    workspacePath: tildePath(record.workspacePath),
    changedFiles: record.changedFiles,
    skipped: record.skipped,
    restoredAt: record.restoredAt,
  };
}

/** A nested repository shows as one entry of mode 160000. Its files are its own. */
function notNested(change: TreeChange): boolean {
  return change.mode !== "160000";
}

/** Going from now to the checkpoint: A comes back, D goes, M and T change back. */
function changeOf(change: TreeChange): FileChange["change"] {
  return change.status === "A" ? "restore" : change.status === "D" ? "remove" : "revert";
}

function count(n: number): string {
  return n === 1 ? "1 file" : `${n.toLocaleString("en-US")} files`;
}

function abortReason(signal: AbortSignal): string {
  return signal.reason === "stopped"
    ? "The run was stopped before it started."
    : "Making the copy took longer than 30 seconds, so the run started without it.";
}

function isFolder(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/**
 * True when every folder between the workspace and the file is a real folder (or not there
 * yet): never a link, never a file. Checked with lstat, from the workspace down.
 */
export function parentsSafe(root: string, path: string): boolean {
  return parentProblem(root, path, new Set()) === null;
}

function parentProblem(root: string, path: string, removals: Set<string>): string | null {
  const parts = path.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) return REFUSED.link;
  let current = root;
  for (let i = 0; i < parts.length - 1; i++) {
    current = join(current, parts[i] as string);
    let info: ReturnType<typeof lstatSync>;
    try {
      info = lstatSync(current);
    } catch {
      return null; // Not there: git makes it, as a real folder.
    }
    if (info.isSymbolicLink()) return REFUSED.link;
    if (!info.isDirectory()) {
      const rel = parts.slice(0, i + 1).join("/");
      return removals.has(rel) ? null : REFUSED.fileInTheWay;
    }
  }
  return null;
}

/** Why a planned change must not happen, or null. */
function refusal(root: string, change: PlannedChange, removals: Set<string>): string | null {
  const parent = parentProblem(root, change.path, removals);
  if (parent !== null) return parent;
  const full = join(root, change.path);
  let info: ReturnType<typeof lstatSync>;
  try {
    info = lstatSync(full);
  } catch {
    return null;
  }
  if (!info.isDirectory()) return null;
  if (change.change === "remove") return REFUSED.folderNow;
  // A file comes back where a folder is now: only when every file in it goes too.
  return everyFileIn(full, change.path, removals) ? null : REFUSED.folderWithOthers;
}

/** True when each entry under the folder (links not followed) is a planned removal. */
function everyFileIn(full: string, rel: string, removals: Set<string>): boolean {
  let entries: import("node:fs").Dirent[];
  try {
    entries = readdirSync(full, { withFileTypes: true });
  } catch {
    return false;
  }
  for (const entry of entries) {
    const path = `${rel}/${entry.name}`;
    if (entry.isDirectory() && !entry.isSymbolicLink()) {
      if (!everyFileIn(join(full, entry.name), path, removals)) return false;
    } else if (!removals.has(path)) return false;
  }
  return true;
}

function removeEmptyParents(dir: string, root: string): void {
  let current = dir;
  while (current !== root && current.startsWith(`${root}${sep}`)) {
    try {
      if (readdirSync(current).length > 0) return;
      rmdirSync(current);
    } catch {
      return;
    }
    current = dirname(current);
  }
}

function gigabytes(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${Number(gb.toFixed(1))} GB` : `${Math.round(bytes / 1024 ** 2)} MB`;
}

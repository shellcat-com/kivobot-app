import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// The hidden git repository behind checkpoints (M2, T39). Every call names its own git folder
// and work tree, so the workspace's own `.git` is never read or written. Nothing from the
// user's environment chooses another repository: every GIT_* variable is dropped. Files are
// stored and written back byte for byte: no filter (such as LFS), no line-ending change.

export interface GitResult {
  code: number;
  stdout: Buffer;
  stderr: string;
}

/** Settings that keep git quiet, local, byte for byte, and from running anything of the user's. */
const SAFE_CONFIG = [
  "core.autocrlf=false",
  "core.safecrlf=false",
  "core.eol=lf",
  "core.attributesFile=/dev/null",
  "core.untrackedCache=false",
  "core.fsmonitor=false",
  "core.hooksPath=/dev/null",
  "core.quotepath=false",
  "core.logAllRefUpdates=false",
  "core.symlinks=true",
  "advice.addEmbeddedRepo=false",
  "gc.auto=0",
  "commit.gpgsign=false",
  "user.name=KivoBot",
  "user.email=checkpoints@kivobot.local",
];

/**
 * In the hidden repository's `info/attributes`, which comes before every `.gitattributes` of
 * the workspace and the user's own: no filter runs and no byte is rewritten.
 */
export const NEUTRAL_ATTRIBUTES =
  "* -filter -text -eol -ident -working-tree-encoding -diff -merge\n";

const DEFAULT_TIMEOUT_MS = 120_000;
/** How long git has to stop after SIGTERM before SIGKILL. */
const KILL_GRACE_MS = 2_000;

/** Stops a child: SIGTERM first, SIGKILL if it is still there after a grace period. */
function stopChild(child: ReturnType<typeof spawn>): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  const timer = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }, KILL_GRACE_MS);
  timer.unref?.();
  child.once("close", () => clearTimeout(timer));
}

function cleanEnv(indexFile: string | null = null): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith("GIT_")) env[key] = value;
  }
  env.GIT_TERMINAL_PROMPT = "0";
  env.GIT_OPTIONAL_LOCKS = "0";
  env.GIT_CONFIG_NOSYSTEM = "1";
  env.LC_ALL = "C";
  if (indexFile !== null) env.GIT_INDEX_FILE = indexFile;
  return env;
}

export class CheckpointGit {
  constructor(
    /** The hidden git folder, such as `<data>/checkpoints/<botId>/repo.git`. */
    readonly gitDir: string,
    private readonly binary = "git",
  ) {}

  /** Each work tree gets its own index, so a bot that moves to another folder starts clean. */
  indexFor(workTree: string): string {
    const hash = createHash("sha256").update(workTree).digest("hex").slice(0, 16);
    return `${this.gitDir}/index-${hash}`;
  }

  /**
   * Makes the git folder the first time. It is bare: the work tree is named on each call.
   * The neutral attributes are written every time, so an older folder gets them too.
   */
  async ensure(): Promise<void> {
    if (!existsSync(`${this.gitDir}/HEAD`)) {
      mkdirSync(this.gitDir, { recursive: true });
      const r = await this.raw(["init", "--bare", "--quiet", this.gitDir], null);
      if (r.code !== 0) throw new Error(`git init failed: ${r.stderr.trim()}`);
    }
    mkdirSync(join(this.gitDir, "info"), { recursive: true });
    writeFileSync(join(this.gitDir, "info", "attributes"), NEUTRAL_ATTRIBUTES);
  }

  /**
   * Removes lock files a killed git left behind. Steps of one bot run one at a time, so no
   * lock is in use when this runs.
   */
  clearLocks(): void {
    if (!existsSync(this.gitDir)) return;
    for (const name of readdirSync(this.gitDir)) {
      if (name.endsWith(".lock")) rmSync(join(this.gitDir, name), { force: true });
    }
  }

  /** Drops one work tree's index, so the next snapshot reads every file again. */
  dropIndex(workTree: string): void {
    rmSync(this.indexFor(workTree), { force: true });
  }

  /** Runs git on this repository with `workTree` as its work tree. Throws when git fails. */
  async run(
    workTree: string | null,
    args: string[],
    options: {
      input?: Buffer | string;
      timeoutMs?: number;
      okCodes?: number[];
      signal?: AbortSignal;
    } = {},
  ): Promise<GitResult> {
    const base = ["--git-dir", this.gitDir];
    if (workTree !== null) base.push("--work-tree", workTree);
    const r = await this.raw([...base, ...args], workTree, options);
    if (!(options.okCodes ?? [0]).includes(r.code)) {
      throw new Error(`git ${args[0]} failed: ${r.stderr.trim() || `exit ${r.code}`}`);
    }
    return r;
  }

  /**
   * Lists the files a checkpoint would hold, stopping once there are more than `max`, or
   * failing after `timeoutMs`.
   */
  async listFiles(
    workTree: string,
    max: number,
    options: { timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<{ files: string[]; over: boolean }> {
    const args = [
      ...SAFE_CONFIG.flatMap((c) => ["-c", c]),
      "--git-dir",
      this.gitDir,
      "--work-tree",
      workTree,
      "ls-files",
      "-z",
      "--cached",
      "--others",
      "--exclude-standard",
    ];
    return new Promise((resolve, reject) => {
      const child = spawn(this.binary, args, {
        cwd: workTree,
        env: cleanEnv(this.indexFor(workTree)),
      });
      const files: string[] = [];
      let rest = "";
      let over = false;
      let stopped: string | null = null;
      let stderr = "";
      const stop = (why: string) => {
        stopped = why;
        stopChild(child);
      };
      const timer = setTimeout(
        () => stop("Listing the files took too long."),
        options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      );
      const onAbort = () => stop("Stopped.");
      options.signal?.addEventListener("abort", onAbort, { once: true });
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk: string) => {
        if (over) return;
        const parts = (rest + chunk).split("\0");
        rest = parts.pop() ?? "";
        for (const part of parts) {
          if (part.length === 0) continue;
          if (files.length >= max) {
            over = true;
            stopChild(child);
            return;
          }
          files.push(part);
        }
      });
      child.stderr.on("data", (chunk: Buffer) => {
        stderr += chunk.toString();
      });
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
        if (over) return resolve({ files, over: true });
        if (stopped !== null) return reject(new Error(stopped));
        if (code !== 0) return reject(new Error(`git ls-files failed: ${stderr.trim()}`));
        // --cached and --others can name a file twice while the index is stale.
        resolve({ files: [...new Set(files)], over: false });
      });
    });
  }

  private raw(
    args: string[],
    cwd: string | null,
    options: { input?: Buffer | string; timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<GitResult> {
    const full = [...SAFE_CONFIG.flatMap((c) => ["-c", c]), ...args];
    if (options.signal?.aborted) return Promise.reject(new Error("Stopped."));
    return new Promise((resolve, reject) => {
      const child = spawn(this.binary, full, {
        ...(cwd !== null && existsSync(cwd) ? { cwd } : {}),
        env: cleanEnv(cwd === null ? null : this.indexFor(cwd)),
        stdio: ["pipe", "pipe", "pipe"],
      });
      const out: Buffer[] = [];
      let stderr = "";
      const timer = setTimeout(() => stopChild(child), options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
      const onAbort = () => stopChild(child);
      options.signal?.addEventListener("abort", onAbort, { once: true });
      child.stdout.on("data", (chunk: Buffer) => out.push(chunk));
      child.stderr.on("data", (chunk: Buffer) => {
        if (stderr.length < 4_000) stderr += chunk.toString();
      });
      child.on("error", (error) => {
        clearTimeout(timer);
        reject(error);
      });
      child.on("close", (code, signal) => {
        clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
        resolve({
          code: code ?? (signal ? 128 : 1),
          stdout: Buffer.concat(out),
          stderr: signal ? `${stderr}\nstopped by ${signal}` : stderr,
        });
      });
      child.stdin.on("error", () => {});
      if (options.input !== undefined) child.stdin.end(options.input);
      else child.stdin.end();
    });
  }
}

/** One line of `git diff-tree -r -z --raw`: the modes, and the status and path. */
export interface TreeChange {
  status: "A" | "D" | "M" | "T";
  path: string;
  /** The mode on the "to" side, or on the "from" side when the file goes. 160000 is a nested repository. */
  mode: string;
}

/** Reads `git diff-tree -r -z --no-renames <from> <to>` output. */
export function parseRawDiff(out: Buffer): TreeChange[] {
  const parts = out.toString("utf8").split("\0");
  const changes: TreeChange[] = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const meta = parts[i] ?? "";
    const path = parts[i + 1] ?? "";
    // ":100644 100644 <sha> <sha> M"
    const m = /^:(\d{6}) (\d{6}) \S+ \S+ ([ADMT])/.exec(meta);
    if (!m || path.length === 0) continue;
    const status = m[3] as TreeChange["status"];
    changes.push({ status, path, mode: status === "D" ? (m[1] ?? "") : (m[2] ?? "") });
  }
  return changes;
}

export function ensureDir(path: string): void {
  mkdirSync(path, { recursive: true });
}

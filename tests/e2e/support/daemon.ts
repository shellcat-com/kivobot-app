import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { DAEMON_PORT, VITE_ORIGIN } from "./ports";

const ROOT = resolve(import.meta.dirname, "../../..");

export interface DaemonOptions {
  /** Multiplies the mock engine's waits. 1 is real speed. */
  delayScale?: number;
  /** More environment for the daemon, such as the phone listener's test mode (T54). */
  env?: Record<string, string>;
}

/**
 * One kivobotd process for one test, on DAEMON_PORT, with the mock connections only
 * (KIVOBOT_DEV=1, KIVOBOT_ENGINES=none) and its own temporary data folder.
 * `restart()` keeps the data folder, so a test can check what survives.
 */
export class TestDaemon {
  readonly dir: string;
  readonly dataDir: string;
  readonly workspaceDir: string;
  /** The launch address of the latest start, with its one-time key. */
  launchUrl = "";
  private proc: ChildProcess | null = null;
  private output = "";
  private history = "";

  constructor(private readonly options: DaemonOptions = {}) {
    this.dir = mkdtempSync(join(tmpdir(), "kivobot-e2e-"));
    this.dataDir = join(this.dir, "data");
    this.workspaceDir = join(this.dir, "workspaces");
    mkdirSync(this.dataDir, { recursive: true });
  }

  /** Starts the daemon and waits for its launch line. */
  async start(): Promise<void> {
    if (this.proc) throw new Error("the daemon is already running");
    this.history += this.output;
    this.output = "";
    const proc = spawn("bun", ["run", join(ROOT, "apps/daemon/src/main.ts")], {
      cwd: ROOT,
      env: {
        ...process.env,
        KIVOBOT_DEV: "1",
        KIVOBOT_ENGINES: "none",
        KIVOBOT_PORT: String(DAEMON_PORT),
        KIVOBOT_DATA_DIR: this.dataDir,
        KIVOBOT_WORKSPACE_DIR: this.workspaceDir,
        KIVOBOT_DEV_ORIGINS: VITE_ORIGIN,
        KIVOBOT_OPEN: "0",
        KIVOBOT_MOCK_DELAY_SCALE: String(this.options.delayScale ?? 0.5),
        ...this.options.env,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    this.proc = proc;
    proc.stdout?.on("data", (chunk: Buffer) => {
      this.output += chunk.toString();
    });
    proc.stderr?.on("data", (chunk: Buffer) => {
      this.output += chunk.toString();
    });

    const deadline = Date.now() + 20_000;
    while (Date.now() < deadline) {
      const match = /Open (http:\/\/\S+)/.exec(this.output);
      if (match?.[1]) {
        const url = new URL(match[1]);
        if (Number(url.port) !== DAEMON_PORT) {
          await this.stop();
          throw new Error(
            `port ${DAEMON_PORT} is taken, so the daemon started on ${url.port}. Stop the other process.`,
          );
        }
        this.launchUrl = match[1];
        return;
      }
      if (proc.exitCode !== null) break;
      await new Promise((r) => setTimeout(r, 50));
    }
    await this.stop();
    throw new Error(`the daemon did not start:\n${this.output}`);
  }

  /** The launch key of the latest start. It works once. */
  get launchKey(): string {
    return new URL(this.launchUrl).hash.replace(/^#k=/, "");
  }

  /** Everything the daemon printed, over every start. */
  get log(): string {
    return this.history + this.output;
  }

  /** Stops the daemon the way a user does: SIGTERM, then waits. */
  async stop(): Promise<void> {
    await this.signal("SIGTERM");
  }

  /** Kills the daemon with no chance to clean up, as a crash would. */
  async kill(): Promise<void> {
    await this.signal("SIGKILL");
  }

  async restart(): Promise<void> {
    await this.stop();
    await this.start();
  }

  /** Stops the daemon and deletes the data folder. */
  async dispose(): Promise<void> {
    await this.stop();
    rmSync(this.dir, { recursive: true, force: true });
  }

  private async signal(signal: NodeJS.Signals): Promise<void> {
    const proc = this.proc;
    if (!proc) return;
    this.proc = null;
    if (proc.exitCode !== null || proc.signalCode !== null) return;
    const exited = new Promise<void>((r) => proc.once("exit", () => r()));
    proc.kill(signal);
    const timeout = new Promise<"timeout">((r) => setTimeout(() => r("timeout"), 10_000));
    if ((await Promise.race([exited, timeout])) === "timeout") {
      proc.kill("SIGKILL");
      await exited;
    }
  }
}

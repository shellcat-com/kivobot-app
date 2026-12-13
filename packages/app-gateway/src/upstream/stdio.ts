import { type ChildProcess, spawn } from "node:child_process";
import { PassThrough } from "node:stream";
import { signalTree, treeSpawnOptions } from "@kivobot/engine-kit/platform";
import {
  type JSONRPCMessage,
  ReadBuffer,
  serializeMessage,
  type Transport,
} from "@modelcontextprotocol/client";

/** How long a server gets to exit after SIGTERM before its process group gets SIGKILL. */
const STOP_GRACE_MS = 2_000;

export interface StdioServerParams {
  command: string;
  args: string[];
  env: Record<string, string>;
  cwd?: string;
}

/**
 * An MCP client transport over a child's stdin and stdout. The child starts in its own
 * process group, and closing the transport ends the whole group, so a server that starts
 * helpers of its own leaves nothing behind.
 */
export class ProcessGroupStdioTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;

  private child: ChildProcess | null = null;
  private readonly buffer = new ReadBuffer();
  // The SDK checks for `stderr` and `pid` to treat this transport as stdio. Stderr is drained
  // and dropped: a server may print anything there, tokens included.
  private readonly errStream = new PassThrough();
  private exited: Promise<void> | null = null;
  /** The server's process group. Kept after the leader exits, for its helpers. */
  private pgid: number | null = null;
  private closing = false;
  private closedNotified = false;

  constructor(private readonly params: StdioServerParams) {
    this.errStream.resume();
  }

  get pid(): number | null {
    return this.child?.pid ?? null;
  }

  get stderr(): PassThrough {
    return this.errStream;
  }

  start(): Promise<void> {
    if (this.child) return Promise.reject(new Error("The server has already started."));
    return new Promise((resolve, reject) => {
      let started = false;
      const child = spawn(this.params.command, this.params.args, {
        env: this.params.env,
        ...(this.params.cwd ? { cwd: this.params.cwd } : {}),
        stdio: ["pipe", "pipe", "pipe"],
        // Its own process group; on Windows attached, stopped with taskkill (T55).
        ...treeSpawnOptions(),
      });
      this.child = child;
      this.exited = new Promise((done) => child.once("exit", () => done()));
      child.once("spawn", () => {
        started = true;
        this.pgid = child.pid ?? null;
        resolve();
      });
      // A server that exits by itself may leave helpers running in its group.
      child.once("exit", () => {
        if (!this.closing && this.pgid !== null) endGroup(this.pgid);
      });
      child.once("error", (error) => {
        if (!started) {
          this.child = null;
          reject(error);
          return;
        }
        this.onerror?.(error);
      });
      child.once("close", () => this.notifyClosed());
      child.stdout?.on("data", (chunk: Buffer) => {
        try {
          this.buffer.append(chunk);
        } catch (error) {
          // One message larger than the buffer allows. The buffer was emptied.
          this.onerror?.(error instanceof Error ? error : new Error(String(error)));
          return;
        }
        this.drain();
      });
      child.stdout?.on("error", (error) => this.onerror?.(error));
      child.stdin?.on("error", (error) => this.onerror?.(error));
      child.stderr?.on("data", () => {});
    });
  }

  send(message: JSONRPCMessage): Promise<void> {
    const stdin = this.child?.stdin;
    if (!stdin || this.closing) return Promise.reject(new Error("The server is not running."));
    return new Promise((resolve) => {
      if (stdin.write(serializeMessage(message))) resolve();
      else stdin.once("drain", () => resolve());
    });
  }

  /** Ends the server's process group: stdin closes, then SIGTERM, then SIGKILL. */
  async close(): Promise<void> {
    if (this.closing) {
      await this.exited;
      return;
    }
    this.closing = true;
    const child = this.child;
    const pgid = this.pgid;
    if (pgid !== null) {
      child?.stdin?.end();
      signalGroup(pgid, "SIGTERM");
      const exited = this.exited ?? Promise.resolve();
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        exited,
        new Promise<void>((done) => {
          timer = setTimeout(done, STOP_GRACE_MS);
        }),
      ]);
      clearTimeout(timer);
      // The leader may be gone while helpers it started still run in its group.
      signalGroup(pgid, "SIGKILL");
      await exited;
    }
    this.buffer.clear();
    this.notifyClosed();
  }

  private drain(): void {
    for (;;) {
      let message: JSONRPCMessage | null;
      try {
        message = this.buffer.readMessage();
      } catch (error) {
        this.onerror?.(error instanceof Error ? error : new Error(String(error)));
        continue;
      }
      if (!message) return;
      this.onmessage?.(message);
    }
  }

  private notifyClosed(): void {
    if (this.closedNotified) return;
    this.closedNotified = true;
    this.child = null;
    this.onclose?.();
  }
}

/** SIGTERM to the group now, SIGKILL after the grace time. */
function endGroup(pgid: number): void {
  signalGroup(pgid, "SIGTERM");
  setTimeout(() => signalGroup(pgid, "SIGKILL"), STOP_GRACE_MS).unref?.();
}

function signalGroup(pgid: number, signal: NodeJS.Signals): void {
  if (pgid <= 1) return;
  try {
    signalTree(pgid, signal);
  } catch {
    // The group is already gone.
  }
}

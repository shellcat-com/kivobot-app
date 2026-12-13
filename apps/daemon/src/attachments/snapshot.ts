import type { Attachment, SnapshotOutcome } from "@kivobot/contracts";
import type { AttachmentFiles } from "./files";

// Snapshots (T37): the user clicks a window on this Mac and the picture joins the draft.
// screencapture -i -W -x <file>: -i lets the user choose, -W starts in window mode, -x keeps
// it quiet. Esc writes no file. Without Screen Recording, macOS gives the app nothing useful,
// so the permission is checked first through CoreGraphics.

export const SCREENCAPTURE = "/usr/sbin/screencapture";
/** How long the user has to pick a window before the capture is called off. */
export const SNAPSHOT_TIMEOUT_MS = 120_000;
/** After SIGTERM, how long screencapture has to end before SIGKILL. */
export const KILL_GRACE_MS = 2_000;
/** The System Settings page for Screen Recording. */
export const SCREEN_SETTINGS_URL =
  "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture";

export interface SnapshotPorts {
  platform: string;
  /** True when the app that runs KivoBot may record the screen. */
  hasScreenAccess(): boolean;
  /** Asks macOS once, which also lists the app under Screen Recording in System Settings. */
  requestScreenAccess(): void;
  /**
   * Runs a command and waits. After `timeoutMs`, or when `signal` aborts, it sends SIGTERM,
   * then SIGKILL after a grace period. `timedOut` says the time ran out.
   */
  run(
    argv: string[],
    timeoutMs: number,
    signal?: AbortSignal,
  ): Promise<{ code: number | null; stderr: string; timedOut: boolean }>;
  now(): Date;
}

export interface SnapshotResult {
  outcome: SnapshotOutcome;
  attachment: Attachment | null;
}

export class SnapshotBusyError extends Error {
  constructor() {
    super("A snapshot is already waiting for a window. Pick one or press Esc first.");
    this.name = "SnapshotBusyError";
  }
}

export class SnapshotUnsupportedError extends Error {
  constructor() {
    super("Snapshots work on macOS only.");
    this.name = "SnapshotUnsupportedError";
  }
}

const PERMISSION_WORDS = /not (permitted|authori[sz]ed)|permission|could not create image/i;

/** Takes one snapshot at a time. */
export class Snapshotter {
  private busy = false;

  constructor(
    private readonly files: AttachmentFiles,
    private readonly ports: SnapshotPorts,
  ) {}

  /** `signal` aborts when the page that asked goes away; the capture is then called off. */
  async capture(botId: string, signal?: AbortSignal): Promise<SnapshotResult> {
    if (this.ports.platform !== "darwin") throw new SnapshotUnsupportedError();
    if (this.busy) throw new SnapshotBusyError();
    if (!this.ports.hasScreenAccess()) {
      this.ports.requestScreenAccess();
      return { outcome: "needs_permission", attachment: null };
    }
    this.busy = true;
    try {
      const reserved = this.files.reserve(botId, ".png");
      const { code, stderr, timedOut } = await this.ports.run(
        [SCREENCAPTURE, "-i", "-W", "-x", "-t", "png", reserved.file],
        SNAPSHOT_TIMEOUT_MS,
        signal,
      );
      if (timedOut || signal?.aborted) {
        // A picture written as the time ran out is not trusted, and is removed.
        this.files.discard(reserved);
        return { outcome: timedOut ? "timed_out" : "cancelled", attachment: null };
      }
      const attachment = this.files.adopt(botId, reserved, snapshotName(this.ports.now()));
      if (attachment) return { outcome: "captured", attachment };
      if (code !== 0 && PERMISSION_WORDS.test(stderr)) {
        return { outcome: "needs_permission", attachment: null };
      }
      return { outcome: "cancelled", attachment: null };
    } finally {
      this.busy = false;
    }
  }
}

/** "snapshot-2026-11-23-164012.png", in local time. */
export function snapshotName(at: Date): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const day = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  return `snapshot-${day}-${two(at.getHours())}${two(at.getMinutes())}${two(at.getSeconds())}.png`;
}

/** The real Mac: CoreGraphics for the permission, Bun.spawn for screencapture. */
export function systemSnapshotPorts(): SnapshotPorts {
  return {
    platform: process.platform,
    hasScreenAccess: () => coreGraphics()?.preflight() ?? true,
    requestScreenAccess: () => coreGraphics()?.request(),
    async run(argv, timeoutMs, signal) {
      const proc = Bun.spawn(argv, { stdin: "ignore", stdout: "ignore", stderr: "pipe" });
      let timedOut = false;
      let killTimer: ReturnType<typeof setTimeout> | null = null;
      const stop = () => {
        if (proc.exitCode !== null || killTimer) return;
        proc.kill("SIGTERM");
        killTimer = setTimeout(() => {
          if (proc.exitCode === null) proc.kill("SIGKILL");
        }, KILL_GRACE_MS);
      };
      const timer = setTimeout(() => {
        timedOut = true;
        stop();
      }, timeoutMs);
      if (signal?.aborted) stop();
      signal?.addEventListener("abort", stop, { once: true });
      try {
        const [code, stderr] = await Promise.all([proc.exited, new Response(proc.stderr).text()]);
        return { code, stderr, timedOut };
      } finally {
        clearTimeout(timer);
        if (killTimer) clearTimeout(killTimer);
        signal?.removeEventListener("abort", stop);
      }
    },
    now: () => new Date(),
  };
}

type CoreGraphics = { preflight(): boolean; request(): void };
let cg: CoreGraphics | null | undefined;

/** CGPreflightScreenCaptureAccess and CGRequestScreenCaptureAccess, or null when not on a Mac. */
function coreGraphics(): CoreGraphics | null {
  if (cg !== undefined) return cg;
  cg = null;
  if (process.platform !== "darwin") return cg;
  try {
    const { dlopen, FFIType } = require("bun:ffi") as typeof import("bun:ffi");
    const lib = dlopen("/System/Library/Frameworks/CoreGraphics.framework/CoreGraphics", {
      CGPreflightScreenCaptureAccess: { args: [], returns: FFIType.bool },
      CGRequestScreenCaptureAccess: { args: [], returns: FFIType.bool },
    });
    cg = {
      preflight: () => Boolean(lib.symbols.CGPreflightScreenCaptureAccess()),
      request: () => {
        lib.symbols.CGRequestScreenCaptureAccess();
      },
    };
  } catch {
    cg = null;
  }
  return cg;
}

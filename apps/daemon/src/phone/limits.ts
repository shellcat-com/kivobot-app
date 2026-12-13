import { isIPv6 } from "node:net";
import type { LogFields, Logger } from "@kivobot/core/ports";

// Limits for the phone listener (T54). Anyone on the Wi-Fi can send it requests, so what a
// refused request costs this Mac is bounded: log lines, open requests, and stored uploads.

export const PHONE_LIMITS = {
  /** Warning and error lines per reason in `logWindowMs`. Past it, one summary line. */
  logLines: 10,
  logWindowMs: 60_000,
  /** Requests one source may have open at once without a paired phone's cookie. */
  openPerAddress: 8,
  /** The same, for all sources together. */
  openTotal: 64,
  /** Seconds an idle connection stays open. A paired phone's requests get longer. */
  idleSeconds: 30,
  pairedIdleSeconds: 255,
  /** Uploads one phone may send in `uploadWindowMs`. */
  uploads: 30,
  uploadWindowMs: 60_000,
  /** Bytes one phone may upload in `quotaWindowMs`. */
  quotaBytes: 200 * 1024 * 1024,
  quotaWindowMs: 24 * 60 * 60 * 1000,
} as const;

function reasonOf(fields: LogFields | undefined): string {
  const reason = fields?.reason ?? fields?.problem;
  return typeof reason === "string" ? reason : "";
}

export interface LimitedLogger extends Logger {
  /** Writes the summary line of every window that has ended. */
  flush(): void;
}

/**
 * A logger for the phone listener. Its warnings and errors are counted for each event and
 * reason: the first 10 in a minute are written, the rest are counted, and one
 * `phone.log_limited` line then says how many were left out. Info lines pass through: the
 * listener writes those only for a paired phone or for the Mac's own actions.
 */
export function limitedLogger(log: Logger, now: () => number = Date.now): LimitedLogger {
  const windows = new Map<string, { start: number; lines: number; dropped: number }>();
  const summary = (key: string, w: { dropped: number }) => {
    if (w.dropped === 0) return;
    const [event = "", reason = ""] = key.split("\n");
    log.warn("phone.log_limited", { event, reason, dropped: w.dropped });
  };
  const allowed = (event: string, fields: LogFields | undefined): boolean => {
    const key = `${event}\n${reasonOf(fields)}`;
    const at = now();
    let w = windows.get(key);
    if (w && at - w.start >= PHONE_LIMITS.logWindowMs) {
      summary(key, w);
      w = undefined;
    }
    if (!w) {
      // A flood of made-up reasons must not grow the table: reasons are the daemon's own
      // words, but the table is bounded anyway.
      if (windows.size >= 256) windows.clear();
      w = { start: at, lines: 0, dropped: 0 };
      windows.set(key, w);
    }
    if (w.lines < PHONE_LIMITS.logLines) {
      w.lines += 1;
      return true;
    }
    w.dropped += 1;
    return false;
  };
  return {
    info: (event, fields) => log.info(event, fields),
    warn: (event, fields) => {
      if (allowed(event, fields)) log.warn(event, fields);
    },
    error: (event, fields) => {
      if (allowed(event, fields)) log.error(event, fields);
    },
    flush() {
      const at = now();
      for (const [key, w] of windows) {
        if (at - w.start < PHONE_LIMITS.logWindowMs) continue;
        summary(key, w);
        windows.delete(key);
      }
    },
  };
}

/** The eight groups of an IPv6 address, or null when the text is not one. */
function ipv6Groups(text: string): number[] | null {
  if (!isIPv6(text)) return null;
  const halves = text.split("::");
  const groups = (part: string | undefined): number[] => {
    const out: number[] = [];
    for (const piece of (part ?? "").split(":")) {
      if (piece === "") continue;
      if (piece.includes(".")) {
        // An IPv4 tail, such as ::ffff:192.168.1.30, is two groups.
        const b = piece.split(".").map(Number);
        out.push(((b[0] ?? 0) << 8) | (b[1] ?? 0), ((b[2] ?? 0) << 8) | (b[3] ?? 0));
      } else {
        out.push(Number.parseInt(piece, 16));
      }
    }
    return out;
  };
  const head = groups(halves[0]);
  const tail = groups(halves[1]);
  const zeros = Math.max(0, 8 - head.length - tail.length);
  const all = [...head, ...Array.from({ length: zeros }, () => 0), ...tail];
  return all.length === 8 ? all : null;
}

/**
 * The name a sender is counted under. An IPv4 address is counted by itself. One machine
 * can take any address in its IPv6 /64, so IPv6 senders are counted by their /64: all of
 * them on one network share a count. IPv4 written as IPv6 (::ffff:a.b.c.d) is the IPv4
 * address.
 */
export function sourceKey(address: string): string {
  const bare = (address.split("%")[0] ?? "").trim().toLowerCase();
  const groups = ipv6Groups(bare);
  if (groups === null) return bare === "" ? "unknown" : bare;
  const g = (i: number) => groups[i] ?? 0;
  if (groups.slice(0, 5).every((n) => n === 0) && g(5) === 0xffff) {
    return `${g(6) >> 8}.${g(6) & 0xff}.${g(7) >> 8}.${g(7) & 0xff}`;
  }
  return `${groups
    .slice(0, 4)
    .map((n) => n.toString(16))
    .join(":")}::/64`;
}

/**
 * Counts the open requests of each source, and of all of them together.
 *
 * A request is open from the time it arrives until its answer is handed to Bun. It is not
 * counted while a slow reader takes the body. Bun.serve (1.3) gives no sign of when a body
 * has been sent: it takes a ReadableStream body into its own memory at once, whatever the
 * reader does, so a stream that frees the place when it closes frees it at once, and costs
 * the whole file in memory. `server.pendingRequests` does count a file answer that is not
 * sent yet, but drops to 0 when the sender adds bytes after its request. Counting slow
 * readers needs a listener that reports its connections. What bounds a stalled reader
 * today is the listener's idle timeout (`idleSeconds`).
 */
export class OpenRequests {
  private readonly open = new Map<string, number>();
  private all = 0;

  /**
   * Takes a place for `source`. Refused when it already has `openPerAddress` open
   * ("source"), or when `openTotal` are open on the whole listener ("total").
   */
  enter(source: string): "ok" | "source" | "total" {
    const count = this.open.get(source) ?? 0;
    if (count >= PHONE_LIMITS.openPerAddress) return "source";
    if (this.all >= PHONE_LIMITS.openTotal) return "total";
    this.open.set(source, count + 1);
    this.all += 1;
    return "ok";
  }

  leave(source: string): void {
    const count = this.open.get(source) ?? 0;
    if (count <= 0) return;
    this.all -= 1;
    if (count === 1) this.open.delete(source);
    else this.open.set(source, count - 1);
  }

  count(source: string): number {
    return this.open.get(source) ?? 0;
  }

  total(): number {
    return this.all;
  }
}

export type UploadRefusal = "rate" | "quota";

/**
 * What each phone uploaded lately. At most 30 uploads a minute and 200 MB a day for one
 * phone. A request is counted at its declared size before its body is read, so many
 * uploads at once cannot pass the limit together. Kept in memory: a restart clears it.
 */
export class UploadBudget {
  private readonly sent = new Map<string, Array<{ at: number; bytes: number }>>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Counts an upload of `bytes` for the phone, or says why it is refused. */
  take(deviceId: string, bytes: number): UploadRefusal | null {
    const at = this.now();
    const list = (this.sent.get(deviceId) ?? []).filter(
      (u) => at - u.at < PHONE_LIMITS.quotaWindowMs,
    );
    this.sent.set(deviceId, list);
    const lately = list.filter((u) => at - u.at < PHONE_LIMITS.uploadWindowMs).length;
    if (lately >= PHONE_LIMITS.uploads) return "rate";
    const used = list.reduce((sum, u) => sum + u.bytes, 0);
    if (used + bytes > PHONE_LIMITS.quotaBytes) return "quota";
    list.push({ at, bytes });
    return null;
  }

  forget(deviceId: string): void {
    this.sent.delete(deviceId);
  }
}

import { randomInt, timingSafeEqual } from "node:crypto";

// The one-time pairing code (T54). The Mac shows it; the phone types it, or reads it from
// the QR code. One code at a time. It works once, ends after 5 minutes, and is never
// logged.
//
// Wrong tries are counted for each source that sends them: an IPv4 address, or an IPv6 /64
// (see `sourceKey` in limits.ts). Five in 5 minutes lock that source for 15 minutes, and
// only that source: a phone at another address can still pair. One machine can use many
// addresses, so the tries against one code are counted too, and 50 end the code. The user
// then shows a new one. No count is ever shared: when the table of sources is full, the
// one used longest ago is dropped.
//
// A try gets the same answer whether the code was wrong, ended, used, or never shown. A
// try with no code counts the same as a wrong one, so the answers cannot tell them apart.

export const PAIRING_LIMITS = {
  digits: 8,
  codeTtlMs: 5 * 60 * 1000,
  /** Wrong tries from one address in `windowMs` before that address is locked. */
  maxWrong: 5,
  windowMs: 5 * 60 * 1000,
  lockMs: 15 * 60 * 1000,
  /** Wrong tries from all addresses against one code before the code ends. */
  maxWrongPerCode: 50,
  /** The most sources remembered. Past it, the one used longest ago is dropped. */
  maxSources: 512,
} as const;

export type PairAttempt =
  | { ok: true }
  | { ok: false; problem: "wrong" }
  | { ok: false; problem: "locked"; lockedUntil: number };

export interface PairingState {
  code: string | null;
  expiresAt: number | null;
}

/** Digits, spaces, and dashes in; digits only out. */
export function normaliseCode(input: string): string {
  return input.replace(/[\s-]/g, "");
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  return left.length === right.length && timingSafeEqual(left, right);
}

interface Source {
  wrong: number[];
  lockedUntil: number;
}

/** Compared when there is no code, so that case takes as long as a wrong code. */
const NO_CODE = "x".repeat(PAIRING_LIMITS.digits);

export class Pairing {
  private code: string | null = null;
  private expiresAt = 0;
  private wrongForCode = 0;
  private readonly sources = new Map<string, Source>();

  constructor(private readonly now: () => number = Date.now) {}

  /** A new code, which replaces the last one. */
  issue(): { code: string; expiresAt: number } {
    let code = "";
    for (let i = 0; i < PAIRING_LIMITS.digits; i++) code += String(randomInt(10));
    this.code = code;
    this.expiresAt = this.now() + PAIRING_LIMITS.codeTtlMs;
    this.wrongForCode = 0;
    return { code, expiresAt: this.expiresAt };
  }

  cancel(): void {
    this.code = null;
    this.expiresAt = 0;
    this.wrongForCode = 0;
  }

  state(): PairingState {
    this.expire(this.now());
    return { code: this.code, expiresAt: this.code ? this.expiresAt : null };
  }

  /** Checks a code sent from `source`, the sender's address. A right code works once. */
  attempt(input: string, source: string): PairAttempt {
    const now = this.now();
    this.expire(now);
    const from = this.source(source, now);
    if (from.lockedUntil > now) {
      return { ok: false, problem: "locked", lockedUntil: from.lockedUntil };
    }
    const right = safeEqual(normaliseCode(input), this.code ?? NO_CODE) && this.code !== null;
    if (right) {
      this.cancel();
      from.wrong = [];
      return { ok: true };
    }
    if (this.code !== null) {
      this.wrongForCode += 1;
      if (this.wrongForCode >= PAIRING_LIMITS.maxWrongPerCode) this.cancel();
    }
    from.wrong.push(now);
    if (from.wrong.length >= PAIRING_LIMITS.maxWrong) {
      from.wrong = [];
      from.lockedUntil = now + PAIRING_LIMITS.lockMs;
      return { ok: false, problem: "locked", lockedUntil: from.lockedUntil };
    }
    return { ok: false, problem: "wrong" };
  }

  /** How many sources are remembered now. */
  remembered(): number {
    return this.sources.size;
  }

  /**
   * The count for one source, with tries older than the window dropped. The map is kept in
   * order of use, oldest first. When it is full, the source used longest ago is dropped,
   * so a new source always starts with its own empty count.
   */
  private source(key: string, now: number): Source {
    let found = this.sources.get(key);
    if (found) {
      this.sources.delete(key);
    } else {
      if (this.sources.size >= PAIRING_LIMITS.maxSources) this.forget(now);
      while (this.sources.size >= PAIRING_LIMITS.maxSources) {
        const oldest = this.sources.keys().next();
        if (oldest.done) break;
        this.sources.delete(oldest.value);
      }
      found = { wrong: [], lockedUntil: 0 };
    }
    this.sources.set(key, found);
    found.wrong = found.wrong.filter((at) => now - at < PAIRING_LIMITS.windowMs);
    return found;
  }

  /** Drops the addresses with no lock and no recent wrong try. */
  private forget(now: number): void {
    for (const [key, s] of this.sources) {
      const recent = s.wrong.some((at) => now - at < PAIRING_LIMITS.windowMs);
      if (s.lockedUntil <= now && !recent) this.sources.delete(key);
    }
  }

  private expire(now: number): void {
    if (this.code !== null && this.expiresAt <= now) this.cancel();
  }
}

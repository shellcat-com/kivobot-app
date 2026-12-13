/** What a secret is replaced with. */
export const REDACTED = "[redacted]";

/** Shorter values are not treated as secrets, so ordinary words are never cut out. */
const MIN_SECRET_LENGTH = 6;

/**
 * The secrets of one app that KivoBot knows: tokens, refresh tokens, client secrets, and
 * pasted tokens. A server could echo any of them back, so everything an app returns goes
 * through `clean` before KivoBot stores, logs, or returns it. The values live in memory only.
 */
export class SecretFilter {
  private readonly values = new Set<string>();

  add(value: string | null | undefined): void {
    if (!value || value.length < MIN_SECRET_LENGTH) return;
    this.values.add(value);
    const encoded = encodeURIComponent(value);
    if (encoded !== value) this.values.add(encoded);
  }

  /** True when `text` holds a known secret. */
  holds(text: string): boolean {
    for (const value of this.values) if (text.includes(value)) return true;
    return false;
  }

  /** `text` with every known secret replaced. */
  text(text: string): string {
    if (this.values.size === 0) return text;
    let out = text;
    // Longest first, so a secret that contains another is replaced whole.
    for (const value of [...this.values].sort((a, b) => b.length - a.length)) {
      if (out.includes(value)) out = out.split(value).join(REDACTED);
    }
    return out;
  }

  /** A copy of `value` with every string in it cleaned, keys included. */
  clean<T>(value: T): T {
    if (this.values.size === 0) return value;
    return this.walk(value) as T;
  }

  private walk(value: unknown): unknown {
    if (typeof value === "string") return this.text(value);
    if (Array.isArray(value)) return value.map((item) => this.walk(item));
    if (value && typeof value === "object") {
      const out: Record<string, unknown> = {};
      for (const [key, item] of Object.entries(value)) out[this.text(key)] = this.walk(item);
      return out;
    }
    return value;
  }
}

import { createHash } from "node:crypto";

// MCP session tokens (master plan 4.7 and 7.1): random 256-bit values, kept in memory only,
// never logged. A stand-in until the bot tools task supplies its own issuer.

export interface TokenInfo {
  botId: string;
  sessionId: string;
  scope: "bot" | "helper";
}

/** How long a revoked token is remembered as ended, and how many are kept at most. */
export const ENDED_TOKEN_MS = 60_000;
const ENDED_TOKEN_MAX = 256;

export class TokenIssuer {
  private readonly tokens = new Map<string, TokenInfo>();
  /**
   * Revoked tokens, as SHA-256 hashes, and when, oldest first. Only so a closing engine's
   * request logs quietly. The raw value is not kept once it is revoked.
   */
  private readonly recent = new Map<string, number>();

  constructor(private readonly now: () => number = Date.now) {}

  issue(botId: string, sessionId: string, scope: TokenInfo["scope"]): string {
    const token = randomToken();
    this.tokens.set(token, { botId, sessionId, scope });
    return token;
  }

  revoke(token: string): void {
    if (!this.tokens.delete(token)) return;
    this.recent.set(hashOf(token), this.now());
    while (this.recent.size > ENDED_TOKEN_MAX) {
      const oldest = this.recent.keys().next().value as string;
      this.recent.delete(oldest);
    }
  }

  lookup(token: string): TokenInfo | null {
    return this.tokens.get(token) ?? null;
  }

  /** True for a token this issuer revoked in the last minute. It is not valid. */
  ended(token: string): boolean {
    const key = hashOf(token);
    const at = this.recent.get(key);
    if (at === undefined) return false;
    if (this.now() - at <= ENDED_TOKEN_MS) return true;
    this.recent.delete(key);
    return false;
  }
}

/** 32 random bytes as base64url. */
export function randomToken(): string {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
}

function hashOf(token: string): string {
  return createHash("sha256").update(token).digest("base64url");
}

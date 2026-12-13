import { describe, expect, test } from "bun:test";
import { ENDED_TOKEN_MS, TokenIssuer } from "./tokens";

describe("TokenIssuer", () => {
  test("a revoked token is invalid, and counts as ended for a minute only", () => {
    let now = 1_000;
    const tokens = new TokenIssuer(() => now);
    const token = tokens.issue("b1", "s1", "helper");
    expect(tokens.lookup(token)).toEqual({ botId: "b1", sessionId: "s1", scope: "helper" });
    expect(tokens.ended(token)).toBe(false);
    tokens.revoke(token);
    expect(tokens.lookup(token)).toBeNull();
    expect(tokens.ended(token)).toBe(true);
    now += ENDED_TOKEN_MS + 1;
    expect(tokens.ended(token)).toBe(false);
  });

  test("a revoked token is kept only as a hash", () => {
    const tokens = new TokenIssuer();
    const token = tokens.issue("b1", "s1", "bot");
    tokens.revoke(token);
    const kept = [...(tokens as unknown as { recent: Map<string, number> }).recent.keys()];
    expect(kept).toHaveLength(1);
    expect(kept[0]).not.toBe(token);
    expect(tokens.ended(token)).toBe(true);
  });

  test("a token never issued is not ended, even after a revoke", () => {
    const tokens = new TokenIssuer();
    tokens.revoke("made-up");
    expect(tokens.ended("made-up")).toBe(false);
  });
});

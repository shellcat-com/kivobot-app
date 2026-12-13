import { describe, expect, test } from "bun:test";
import { normaliseCode, PAIRING_LIMITS, Pairing } from "./pairing";

function clock(start = 1_000_000) {
  let now = start;
  return {
    now: () => now,
    advance(ms: number) {
      now += ms;
    },
  };
}

function wrongFor(code: string): string {
  return code === "00000000" ? "11111111" : "00000000";
}

const PHONE = "192.168.1.30";
const OTHER = "192.168.1.31";
const WRONG = { ok: false, problem: "wrong" } as const;

describe("pairing code", () => {
  test("eight random digits, five minutes", () => {
    const c = clock();
    const pairing = new Pairing(c.now);
    const issued = pairing.issue();
    expect(issued.code).toMatch(/^\d{8}$/);
    expect(issued.expiresAt).toBe(c.now() + 5 * 60 * 1000);
    const codes = new Set(Array.from({ length: 50 }, () => pairing.issue().code));
    expect(codes.size).toBeGreaterThan(45);
  });

  test("works once", () => {
    const pairing = new Pairing(clock().now);
    const { code } = pairing.issue();
    expect(pairing.attempt(code, PHONE)).toEqual({ ok: true });
    expect(pairing.attempt(code, PHONE)).toEqual(WRONG);
    expect(pairing.state().code).toBeNull();
  });

  test("spaces and dashes are ignored", () => {
    const pairing = new Pairing(clock().now);
    const { code } = pairing.issue();
    expect(normaliseCode(`${code.slice(0, 4)} - ${code.slice(4)}`)).toBe(code);
    expect(pairing.attempt(`${code.slice(0, 4)} ${code.slice(4)}`, PHONE)).toEqual({ ok: true });
  });

  test("ends after five minutes", () => {
    const c = clock();
    const pairing = new Pairing(c.now);
    const { code } = pairing.issue();
    c.advance(PAIRING_LIMITS.codeTtlMs - 1);
    expect(pairing.state().code).toBe(code);
    c.advance(1);
    expect(pairing.state().code).toBeNull();
    expect(pairing.attempt(code, PHONE)).toEqual(WRONG);
  });

  test("a new code replaces the old one", () => {
    const pairing = new Pairing(clock().now);
    const first = pairing.issue().code;
    let second = pairing.issue().code;
    while (second === first) second = pairing.issue().code;
    expect(pairing.attempt(first, PHONE).ok).toBe(false);
    expect(pairing.attempt(second, PHONE)).toEqual({ ok: true });
  });

  test("a wrong code, a used code, an ended code, and no code get the same answer", () => {
    const c = clock();
    const none = new Pairing(c.now);
    const answers = [none.attempt("12345678", "a")];
    const wrong = new Pairing(c.now);
    answers.push(wrong.attempt(wrongFor(wrong.issue().code), "a"));
    const used = new Pairing(c.now);
    const usedCode = used.issue().code;
    used.attempt(usedCode, "b");
    answers.push(used.attempt(usedCode, "a"));
    const ended = new Pairing(c.now);
    const endedCode = ended.issue().code;
    c.advance(PAIRING_LIMITS.codeTtlMs);
    answers.push(ended.attempt(endedCode, "a"));
    for (const answer of answers) expect(answer).toEqual(WRONG);
  });

  test("tries with no code count like wrong ones: the fifth locks that address", () => {
    const c = clock();
    const pairing = new Pairing(c.now);
    for (let i = 0; i < 4; i++) expect(pairing.attempt("12345678", PHONE)).toEqual(WRONG);
    expect(pairing.attempt("12345678", PHONE)).toEqual({
      ok: false,
      problem: "locked",
      lockedUntil: c.now() + PAIRING_LIMITS.lockMs,
    });
  });

  test("five wrong tries lock that address for 15 minutes, and no other", () => {
    const c = clock();
    const pairing = new Pairing(c.now);
    const { code } = pairing.issue();
    const wrong = wrongFor(code);
    for (let i = 0; i < 4; i++) expect(pairing.attempt(wrong, PHONE)).toEqual(WRONG);
    const lockedUntil = c.now() + 15 * 60 * 1000;
    expect(pairing.attempt(wrong, PHONE)).toEqual({ ok: false, problem: "locked", lockedUntil });
    // The locked address is refused even with the right code.
    expect(pairing.attempt(code, PHONE)).toEqual({ ok: false, problem: "locked", lockedUntil });
    // The code is still good, and another address pairs with it.
    expect(pairing.state().code).toBe(code);
    expect(pairing.attempt(code, OTHER)).toEqual({ ok: true });
    // The lock ends after 15 minutes.
    c.advance(15 * 60 * 1000 - 1);
    expect(pairing.attempt("0", PHONE)).toMatchObject({ problem: "locked" });
    c.advance(1);
    const next = pairing.issue().code;
    expect(pairing.attempt(next, PHONE)).toEqual({ ok: true });
  });

  test("wrong tries older than the window do not count", () => {
    const c = clock();
    const pairing = new Pairing(c.now);
    for (let round = 0; round < 3; round++) {
      const { code } = pairing.issue();
      for (let i = 0; i < 4; i++) expect(pairing.attempt(wrongFor(code), PHONE)).toEqual(WRONG);
      c.advance(PAIRING_LIMITS.windowMs);
    }
    const { code } = pairing.issue();
    expect(pairing.attempt(code, PHONE)).toEqual({ ok: true });
  });

  test("50 wrong tries from many addresses end the code; a new code works", () => {
    const pairing = new Pairing(clock().now);
    const { code } = pairing.issue();
    const wrong = wrongFor(code);
    for (let i = 0; i < PAIRING_LIMITS.maxWrongPerCode - 1; i++) {
      // Two tries from each address: none of them gets locked.
      expect(pairing.attempt(wrong, `10.0.0.${Math.floor(i / 2)}`)).toEqual(WRONG);
    }
    expect(pairing.state().code).toBe(code);
    expect(pairing.attempt(wrong, "10.0.1.1")).toEqual(WRONG);
    expect(pairing.state().code).toBeNull();
    // The right code is gone for everyone, with the same answer as a wrong one.
    expect(pairing.attempt(code, OTHER)).toEqual(WRONG);
    // Nothing is locked for the Mac: the user shows a new code and a phone pairs.
    const next = pairing.issue().code;
    expect(pairing.attempt(next, PHONE)).toEqual({ ok: true });
  });

  test("filling the table of sources never locks a new source", () => {
    const pairing = new Pairing(clock().now);
    // An attacker fills the table, and locks every source it used.
    for (let i = 0; i < PAIRING_LIMITS.maxSources; i++) {
      for (let n = 0; n < PAIRING_LIMITS.maxWrong; n++) pairing.attempt("1", `a${i}`);
    }
    expect(pairing.remembered()).toBe(PAIRING_LIMITS.maxSources);
    expect(pairing.attempt("1", "a0")).toMatchObject({ problem: "locked" });
    // Far more new sources than the table holds: each has its own count, starting at
    // nothing. None is locked by the tries of another, and the table does not grow.
    for (let i = 0; i < PAIRING_LIMITS.maxSources * 3; i++) {
      expect(pairing.attempt("1", `late${i}`)).toEqual(WRONG);
    }
    expect(pairing.remembered()).toBe(PAIRING_LIMITS.maxSources);
    // A real phone that shows up now pairs with the right code.
    const { code } = pairing.issue();
    expect(pairing.attempt(code, PHONE)).toEqual({ ok: true });
  });

  test("when the table is full, the source used longest ago is the one dropped", () => {
    const c = clock();
    const pairing = new Pairing(c.now);
    for (let i = 0; i < PAIRING_LIMITS.maxSources; i++) pairing.attempt("1", `a${i}`);
    // a0 is used again, so a1 is now the oldest.
    for (let n = 0; n < 3; n++) pairing.attempt("1", "a0");
    pairing.attempt("1", "new");
    // a0 kept its four wrong tries: the next is its fifth.
    expect(pairing.attempt("1", "a0")).toMatchObject({ problem: "locked" });
    // a1 was dropped: it starts again, and four more tries do not lock it.
    for (let n = 0; n < PAIRING_LIMITS.maxWrong - 1; n++) {
      expect(pairing.attempt("1", "a1")).toEqual(WRONG);
    }
    expect(pairing.remembered()).toBe(PAIRING_LIMITS.maxSources);
  });

  test("a longer or shorter guess is just wrong", () => {
    const pairing = new Pairing(clock().now);
    const { code } = pairing.issue();
    expect(pairing.attempt(`${code}0`, "a")).toEqual(WRONG);
    expect(pairing.attempt(code.slice(1), "b")).toEqual(WRONG);
    expect(pairing.attempt("", "c")).toEqual(WRONG);
    expect(pairing.attempt("xxxxxxxx", "d")).toEqual(WRONG);
  });
});

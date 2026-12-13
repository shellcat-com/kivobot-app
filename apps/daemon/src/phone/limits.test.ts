import { describe, expect, test } from "bun:test";
import { limitedLogger, OpenRequests, PHONE_LIMITS, sourceKey, UploadBudget } from "./limits";
import { PAIRING_LIMITS, Pairing } from "./pairing";

function clock(start = 1_000_000) {
  let now = start;
  return {
    now: () => now,
    advance(ms: number) {
      now += ms;
    },
  };
}

function recorder() {
  const lines: string[] = [];
  const write = (level: string) => (event: string, fields?: unknown) =>
    void lines.push(`${level} ${event} ${JSON.stringify(fields ?? {})}`);
  return { lines, log: { info: write("info"), warn: write("warn"), error: write("error") } };
}

describe("the phone listener's log", () => {
  test("10 lines a minute for one reason, then one line with the count", () => {
    const c = clock();
    const { lines, log } = recorder();
    const limited = limitedLogger(log, c.now);
    for (let i = 0; i < 5000; i++) limited.warn("phone.ws_refused", { reason: "cookie" });
    expect(lines).toHaveLength(PHONE_LIMITS.logLines);
    // The next minute: the count of what was left out, then lines again.
    c.advance(PHONE_LIMITS.logWindowMs);
    limited.warn("phone.ws_refused", { reason: "cookie" });
    expect(lines).toHaveLength(PHONE_LIMITS.logLines + 2);
    expect(lines[PHONE_LIMITS.logLines]).toBe(
      'warn phone.log_limited {"event":"phone.ws_refused","reason":"cookie","dropped":4990}',
    );
  });

  test("each reason has its own count", () => {
    const { lines, log } = recorder();
    const limited = limitedLogger(log, clock().now);
    for (let i = 0; i < 50; i++) {
      limited.warn("phone.ws_refused", { reason: "cookie" });
      limited.warn("phone.ws_refused", { reason: "host_or_origin" });
      limited.warn("phone.pair_refused", { problem: "wrong" });
      limited.error("attachments.failed", { message: `different each time ${i}` });
    }
    expect(lines).toHaveLength(4 * PHONE_LIMITS.logLines);
  });

  test("flush writes the count once the minute is over, with no new line needed", () => {
    const c = clock();
    const { lines, log } = recorder();
    const limited = limitedLogger(log, c.now);
    for (let i = 0; i < 12; i++) limited.warn("phone.refused", { reason: "too_many_open" });
    limited.flush();
    expect(lines).toHaveLength(10);
    c.advance(PHONE_LIMITS.logWindowMs);
    limited.flush();
    limited.flush();
    expect(lines).toHaveLength(11);
    expect(lines[10]).toContain('"dropped":2');
  });

  test("a quiet reason writes no count, and info lines pass", () => {
    const c = clock();
    const { lines, log } = recorder();
    const limited = limitedLogger(log, c.now);
    limited.warn("phone.ws_refused", { reason: "cookie" });
    for (let i = 0; i < 30; i++) limited.info("phone.paired", { device: "d" });
    c.advance(PHONE_LIMITS.logWindowMs);
    limited.flush();
    expect(lines).toHaveLength(31);
  });
});

describe("open requests for each address", () => {
  test("8 at once for one address; another address is not held back", () => {
    const open = new OpenRequests();
    for (let i = 0; i < PHONE_LIMITS.openPerAddress; i++) {
      expect(open.enter("192.168.1.66")).toBe("ok");
    }
    expect(open.enter("192.168.1.66")).toBe("source");
    expect(open.enter("192.168.1.30")).toBe("ok");
    open.leave("192.168.1.66");
    expect(open.enter("192.168.1.66")).toBe("ok");
    for (let i = 0; i < PHONE_LIMITS.openPerAddress; i++) open.leave("192.168.1.66");
    expect(open.count("192.168.1.66")).toBe(0);
    open.leave("192.168.1.66");
    expect(open.count("192.168.1.66")).toBe(0);
    expect(open.total()).toBe(1);
  });

  test("64 at once for all sources together, however many sources there are", () => {
    const open = new OpenRequests();
    for (let i = 0; i < PHONE_LIMITS.openTotal; i++) {
      expect(open.enter(`10.0.0.${i}`)).toBe("ok");
    }
    expect(open.total()).toBe(PHONE_LIMITS.openTotal);
    expect(open.enter("10.0.1.1")).toBe("total");
    expect(open.count("10.0.1.1")).toBe(0);
    open.leave("10.0.0.0");
    expect(open.enter("10.0.1.1")).toBe("ok");
    // A leave with no place taken does not free one.
    open.leave("10.9.9.9");
    expect(open.total()).toBe(PHONE_LIMITS.openTotal);
  });
});

describe("what a sender is counted under", () => {
  test("an IPv4 address is itself, in either spelling", () => {
    expect(sourceKey("192.168.1.30")).toBe("192.168.1.30");
    expect(sourceKey("::ffff:192.168.1.30")).toBe("192.168.1.30");
    expect(sourceKey("::FFFF:c0a8:11e")).toBe("192.168.1.30");
    expect(sourceKey("")).toBe("unknown");
    expect(sourceKey("unknown")).toBe("unknown");
  });

  test("IPv6 addresses in one /64 are one source", () => {
    const a = sourceKey("fd00:1:2:3:aaaa:bbbb:cccc:dddd");
    expect(a).toBe("fd00:1:2:3::/64");
    expect(sourceKey("fd00:1:2:3::1")).toBe(a);
    expect(sourceKey("FD00:0001:0002:0003:1:2:3:4")).toBe(a);
    expect(sourceKey("fd00:1:2:4::1")).not.toBe(a);
    // The scope of a link-local address is not part of it.
    expect(sourceKey("fe80::1c2d:3e4f:5a6b:7c8d%en0")).toBe("fe80:0:0:0::/64");
    expect(sourceKey("::1")).toBe("0:0:0:0::/64");
  });

  test("a machine that walks through its /64 is one source to the pairing lock", () => {
    const pairing = new Pairing(clock().now);
    for (let i = 0; i < PAIRING_LIMITS.maxWrong - 1; i++) {
      const res = pairing.attempt("1", sourceKey(`fd00:1:2:3::${(i + 1).toString(16)}`));
      expect(res).toEqual({ ok: false, problem: "wrong" });
    }
    expect(pairing.attempt("1", sourceKey("fd00:1:2:3::ffff"))).toMatchObject({
      problem: "locked",
    });
    expect(pairing.remembered()).toBe(1);
  });
});

describe("what one phone may upload", () => {
  const MB = 1024 * 1024;

  test("200 MB a day for each phone", () => {
    const c = clock();
    const budget = new UploadBudget(c.now);
    for (let i = 0; i < 10; i++) {
      expect(budget.take("a", 20 * MB)).toBeNull();
      c.advance(PHONE_LIMITS.uploadWindowMs);
    }
    expect(budget.take("a", 1)).toBe("quota");
    // Another phone has its own 200 MB.
    expect(budget.take("b", 20 * MB)).toBeNull();
    // A day after the first upload, that upload no longer counts.
    c.advance(PHONE_LIMITS.quotaWindowMs - 10 * PHONE_LIMITS.uploadWindowMs);
    expect(budget.take("a", 20 * MB)).toBeNull();
    expect(budget.take("a", 1)).toBe("quota");
  });

  test("30 uploads a minute for each phone", () => {
    const c = clock();
    const budget = new UploadBudget(c.now);
    for (let i = 0; i < PHONE_LIMITS.uploads; i++) expect(budget.take("a", 10)).toBeNull();
    expect(budget.take("a", 10)).toBe("rate");
    expect(budget.take("b", 10)).toBeNull();
    c.advance(PHONE_LIMITS.uploadWindowMs);
    expect(budget.take("a", 10)).toBeNull();
  });

  test("a refused upload is not counted", () => {
    const budget = new UploadBudget(clock().now);
    expect(budget.take("a", 199 * MB)).toBeNull();
    expect(budget.take("a", 2 * MB)).toBe("quota");
    expect(budget.take("a", 1 * MB)).toBeNull();
  });
});

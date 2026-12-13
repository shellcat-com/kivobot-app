import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EngineEvent } from "../types";
import { createRecorder } from "./recorder";
import { redactValue } from "./redact";
import { replay } from "./replay";
import { loadTranscript, parseTranscript } from "./transcript";

const FIXTURES = join(import.meta.dir, "../../../../tests/fixtures/transcripts");

// A small stand-in for the Claude adapter's mapper, enough to read the plain reply.
// The real mapper belongs to T04.
function claudeTestMapper() {
  let text = "";
  return {
    map(msg: unknown): EngineEvent[] | null {
      const m = msg as {
        type?: string;
        subtype?: string;
        session_id?: string;
        event?: { type?: string; delta?: { type?: string; text?: string } };
        usage?: { input_tokens?: number; output_tokens?: number };
        total_cost_usd?: number;
      };
      if (m.type === "system" && m.subtype === "init" && m.session_id) {
        return [{ type: "session", engineSessionId: m.session_id }];
      }
      if (
        m.type === "stream_event" &&
        m.event?.type === "content_block_delta" &&
        m.event.delta?.type === "text_delta"
      ) {
        text += m.event.delta.text ?? "";
        return [{ type: "text_delta", text: m.event.delta.text ?? "" }];
      }
      if (m.type === "result") {
        const done: EngineEvent[] = [{ type: "text_done", text }];
        done.push({
          type: "usage",
          inputTokens: m.usage?.input_tokens,
          outputTokens: m.usage?.output_tokens,
          costUsd: m.total_cost_usd,
        });
        done.push({ type: "turn_end", status: m.subtype === "success" ? "completed" : "failed" });
        return done;
      }
      return null;
    },
  };
}

describe("replay", () => {
  test("plays the recorded Claude plain reply through a mapper", () => {
    const events = replay(join(FIXTURES, "claude/plain-reply.jsonl"), claudeTestMapper());
    expect(events.map((e) => e.type)).toEqual([
      "session",
      "text_delta",
      "text_done",
      "usage",
      "turn_end",
    ]);
    expect(events[2]).toEqual({ type: "text_done", text: "hello from kivobot" });
    expect(events.at(-1)).toEqual({ type: "turn_end", status: "completed" });
  });

  test("passes only engine lines by default, and the chosen directions when asked", () => {
    const lines = parseTranscript(
      [
        JSON.stringify({ t: 0, dir: "out", msg: { n: 1 } }),
        JSON.stringify({ t: 1, dir: "in", msg: { n: 2 } }),
        JSON.stringify({ t: 2, dir: "note", msg: { n: 3 } }),
      ].join("\n"),
    );
    const seen: number[] = [];
    const mapper = (msg: unknown) => {
      seen.push((msg as { n: number }).n);
      return null;
    };
    replay(lines, mapper);
    expect(seen).toEqual([2]);
    seen.length = 0;
    replay(lines, mapper, { dirs: ["out", "in"] });
    expect(seen).toEqual([1, 2]);
  });

  test("runs flush after the last line", () => {
    const events = replay([{ t: 0, dir: "in", msg: {} }], {
      map: () => null,
      flush: () => [{ type: "turn_end", status: "interrupted" }],
    });
    expect(events).toEqual([{ type: "turn_end", status: "interrupted" }]);
  });

  test("rejects a line that is not a transcript line", () => {
    expect(() => parseTranscript('{"t":0,"dir":"in","msg":{}}\nnot json\n')).toThrow("line 2");
    expect(() => parseTranscript('{"dir":"in"}\n')).toThrow("line 1");
  });
});

describe("recorder", () => {
  test("records with times from the first line, redacts, and saves a loadable file", () => {
    let clock = 1000;
    const rec = createRecorder({
      now: () => clock,
      home: "/Users/someone",
      user: "someone",
      secrets: ["s3cret-token"],
    });
    const msg = { cwd: "/Users/someone/proj", headers: { Authorization: "Bearer s3cret-token" } };
    rec.record("out", msg);
    msg.cwd = "changed after record";
    clock = 1250;
    rec.record("in", { account: { email: "a.person@example.org", accountId: "acct_123" } });
    const dir = mkdtempSync(join(tmpdir(), "kivobot-replay-"));
    const path = join(dir, "t.jsonl");
    rec.save(path);
    const lines = loadTranscript(path);
    expect(lines).toEqual([
      {
        t: 0,
        dir: "out",
        msg: { cwd: "/Users/dev/proj", headers: { Authorization: "Bearer test-token" } },
      },
      {
        t: 250,
        dir: "in",
        msg: { account: { email: "dev@example.com", accountId: "<redacted>" } },
      },
    ]);
    expect(readFileSync(path, "utf8").endsWith("\n")).toBe(true);
  });
});

describe("redactValue", () => {
  test("cleans home paths, emails, bearer tokens, and JWT-like strings", () => {
    const out = redactValue({
      a: "/Users/alice/x and /Users/dev/y",
      b: "mail bob@corp.io now",
      c: "Bearer abcdefghijklmnop",
      d: "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U",
    });
    expect(out).toEqual({
      a: "/Users/dev/x and /Users/dev/y",
      b: "mail dev@example.com now",
      c: "Bearer test-token",
      d: "<jwt>",
    });
  });

  test("replaces every /Users/<name> except exactly /Users/dev", () => {
    expect(
      redactValue([
        "/Users/dev.real/x",
        "/Users/dev-ops/x",
        "/Users/dev_2",
        "/Users/dev/x",
        "in /Users/dev.",
        "/Users/Shared/y",
      ]),
    ).toEqual([
      "/Users/dev/x",
      "/Users/dev/x",
      "/Users/dev",
      "/Users/dev/x",
      "in /Users/dev.",
      "/Users/dev/y",
    ]);
  });

  test("cleans object keys as well as values", () => {
    expect(
      redactValue<unknown>({ "/Users/alice/proj": 1, "bob@corp.io": { "/Users/carol/x": "kept" } }),
    ).toEqual({ "/Users/dev/proj": 1, "dev@example.com": { "/Users/dev/x": "kept" } });
  });

  test("matches Bearer in any case and blanks Basic credentials", () => {
    expect(
      redactValue([
        "bearer abcdefghijklmnop",
        "BEARER ABCDEFGH12345678",
        "Basic dXNlcjpwYXNzd29yZA==",
        "basic QWxhZGRpbjpvcGVuIHNlc2FtZQ==",
        "Basic authentication is off",
        "Bearer test-token",
      ]),
    ).toEqual([
      "bearer test-token",
      "BEARER test-token",
      "Basic test-token",
      "basic test-token",
      "Basic authentication is off",
      "Bearer test-token",
    ]);
  });

  test("blanks strings under secret keys and keeps token counts", () => {
    expect(
      redactValue({
        Authorization: "Bearer short",
        authorization: "raw-credential",
        "X-Api-Key": "abc",
        cookie: "sid=1",
        "Set-Cookie": ["sid=1; Path=/", "t=2"],
        access_token: "at",
        refreshToken: "rt",
        clientSecret: "cs",
        db_password: "pw",
        nested_secret: { value: "v", count: 2 },
        input_tokens: 12,
        tokenUsage: { total: { totalTokens: 5 } },
        empty_token: "",
        no_token: null,
      }),
    ).toEqual({
      Authorization: "Bearer test-token",
      authorization: "test-token",
      "X-Api-Key": "<redacted>",
      cookie: "<redacted>",
      "Set-Cookie": ["<redacted>", "<redacted>"],
      access_token: "<redacted>",
      refreshToken: "<redacted>",
      clientSecret: "<redacted>",
      db_password: "<redacted>",
      nested_secret: { value: "<redacted>", count: 2 },
      input_tokens: 12,
      tokenUsage: { total: { totalTokens: 5 } },
      empty_token: "",
      no_token: null,
    });
  });

  test("blanks organization and account ids", () => {
    const out = redactValue({
      organization: { name: "Acme", id: "o1" },
      organization_uuid: "u",
      org_id: "o",
      orgId: "o",
      chatgpt_account_id: "c",
      account_id: "a",
      accountId: "a",
    });
    for (const value of Object.values(out)) expect(value as unknown).toBe("<redacted>");
    expect(Object.keys(out)).toHaveLength(7);
  });

  test("replaces token values in URL queries", () => {
    expect(
      redactValue([
        "http://127.0.0.1:1/mcp?token=abc123&x=1",
        "ws://h/p?a=1&token=zzz#frag",
        "http://h/p?token=test-token",
      ]),
    ).toEqual([
      "http://127.0.0.1:1/mcp?token=test-token&x=1",
      "ws://h/p?a=1&token=test-token#frag",
      "http://h/p?token=test-token",
    ]);
  });

  test("blanks rate_limit_info and planType", () => {
    expect(
      redactValue<unknown>({
        rate_limit_info: { status: "allowed_warning", utilization: 0.87 },
        rateLimits: { planType: "plus", primary: { usedPercent: 8 }, other: null },
        planType: null,
      }),
    ).toEqual({
      rate_limit_info: "<redacted>",
      rateLimits: { planType: "<redacted>", primary: { usedPercent: 8 }, other: null },
      planType: null,
    });
  });

  test("drops claude.ai connector servers and tools from lists", () => {
    expect(
      redactValue({
        tools: ["Bash", "mcp__claude_ai_Example__read", "mcp__kivobot__echo"],
        mcp_servers: [
          { name: "kivobot", status: "connected", source: "dynamic" },
          { name: "claude.ai Example", status: "connected", source: "claudeai" },
        ],
      }),
    ).toEqual({
      tools: ["Bash", "mcp__kivobot__echo"],
      mcp_servers: [{ name: "kivobot", status: "connected", source: "dynamic" }],
    });
  });
});

describe("committed fixtures", () => {
  const files = [...new Bun.Glob("*/*.jsonl").scanSync(FIXTURES)].sort();

  test("are unchanged by another pass of redaction", () => {
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const lines = loadTranscript(join(FIXTURES, file));
      expect({ file, lines: redactValue(lines) }).toEqual({ file, lines });
    }
  });

  test("hold no claude.ai connector, no other email, and no other home folder", () => {
    for (const file of files) {
      const text = readFileSync(join(FIXTURES, file), "utf8");
      expect({ file, hit: /claude_ai|claudeai/i.exec(text)?.[0] }).toEqual({
        file,
        hit: undefined,
      });
      const emails = text.match(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g) ?? [];
      expect({ file, emails: emails.filter((e) => e !== "dev@example.com") }).toEqual({
        file,
        emails: [],
      });
      const homes = text.match(/\/Users\/[^/"\\\s]+/g) ?? [];
      expect({ file, homes: homes.filter((h) => h !== "/Users/dev") }).toEqual({ file, homes: [] });
    }
  });
});

describe("machine identity", () => {
  test("blanks host names, installation ids, and workspace names", () => {
    const out = redactValue({
      method: "remoteControl/status/changed",
      params: { hostname: "a-real-mac", installationId: "inst-9", workspaceName: "Acme" },
    }) as { params: Record<string, string> };
    expect(out.params.hostname).toBe("<redacted>");
    expect(out.params.installationId).toBe("<redacted>");
    expect(out.params.workspaceName).toBe("<redacted>");
  });
});

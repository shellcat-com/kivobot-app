// probe() keeps only the sign-in flag, the method, and the plan label from `claude auth status`.

import { afterAll, describe, expect, test } from "bun:test";
import type { ProbeTarget } from "@kivobot/engine-kit";
import { createClaudeAdapter } from "./adapter";
import { parseAuthStatus, probe } from "./probe";
import { makeFakeBinary } from "./testing/fake-binary";
import { compareVersions, parseVersion } from "./version";

// The shape `claude auth status` prints, with made-up values.
const SIGNED_IN = {
  loggedIn: true,
  authMethod: "claude.ai",
  apiProvider: "firstParty",
  email: "dev@example.com",
  orgId: "00000000-0000-0000-0000-000000000000",
  orgName: "Example Org",
  subscriptionType: "max",
  planTier: "max_20x",
  loginExpiresAt: "2026-12-01T00:00:00Z",
  configDirectory: "/Users/dev/.claude",
  token: "secret-token",
};

const FORBIDDEN = ["email", "org", "token", "secret", "Example Org", "dev@example.com", "max_20x"];

describe("parseAuthStatus", () => {
  test("a plan sign-in keeps only signed in, the method, and the plan label", () => {
    expect(parseAuthStatus(JSON.stringify(SIGNED_IN))).toEqual({
      signedIn: true,
      method: "plan",
      planLabel: "Max",
      billing: "plan",
    });
  });

  test("signed out, an API key, a cloud provider, and bad text", () => {
    expect(parseAuthStatus('{"loggedIn":false}')).toEqual({
      signedIn: false,
      method: null,
      planLabel: null,
      billing: "unknown",
    });
    expect(parseAuthStatus('{"loggedIn":true,"authMethod":"api_key"}')).toMatchObject({
      method: "API key",
      billing: "api_key",
      planLabel: null,
    });
    expect(
      parseAuthStatus('{"loggedIn":true,"authMethod":"x","apiProvider":"bedrock"}'),
    ).toMatchObject({ method: "cloud provider" });
    expect(parseAuthStatus("not json")).toBeNull();
    expect(parseAuthStatus("[]")).toBeNull();
  });
});

describe("probe with a fake claude binary", () => {
  const fake = makeFakeBinary();
  afterAll(() => fake.remove());
  const target = (auth: unknown, extra: Partial<ProbeTarget> = {}): ProbeTarget => ({
    preset: null,
    path: `${fake.dir}:/usr/bin:/bin`,
    binaryPathOverride: null,
    env: { HOME: "/tmp", FAKE_CLAUDE_AUTH: JSON.stringify(auth) },
    timeoutMs: 10_000,
    ...extra,
  });

  test("a signed-in Claude Code: no email, organisation, or token field leaves probe", async () => {
    const result = await probe(target(SIGNED_IN));
    expect(result).toMatchObject({
      label: "Claude Code",
      binaryPath: fake.path,
      version: "2.1.328",
      state: "connected",
      signInMethod: "plan",
      planLabel: "Max",
      billing: "plan",
      error: null,
    });
    expect(Object.keys(result).sort()).toEqual([
      "billing",
      "binaryPath",
      "capabilities",
      "error",
      "label",
      "planLabel",
      "signInMethod",
      "state",
      "version",
    ]);
    const text = JSON.stringify(result);
    for (const word of FORBIDDEN) expect(text).not.toContain(word);
  });

  test("signed out", async () => {
    const result = await probe(target({ loggedIn: false }));
    expect(result.state).toBe("needs_sign_in");
    expect(result.planLabel).toBeNull();
  });

  test("not installed, and a chosen binary that does not exist", async () => {
    expect((await probe(target({}, { path: "/nonexistent" }))).state).toBe("not_installed");
    const missing = await probe(target({}, { binaryPathOverride: "/nonexistent/claude" }));
    expect(missing.state).toBe("not_installed");
  });

  test("a chosen binary is used instead of PATH", async () => {
    const result = await probe(
      target(SIGNED_IN, { path: "/nonexistent", binaryPathOverride: fake.path }),
    );
    expect(result.binaryPath).toBe(fake.path);
    expect(result.state).toBe("connected");
  });

  test("the sign-in command is claude auth login", () => {
    const adapter = createClaudeAdapter();
    const connection = { binaryPath: "/Users/dev/.local/bin/claude" } as never;
    expect(adapter.signInCommand(connection)).toEqual({
      argv: ["/Users/dev/.local/bin/claude", "auth", "login"],
    });
  });
});

describe("versions", () => {
  test("parse and compare", () => {
    expect(parseVersion("2.1.328 (Claude Code)")).toBe("2.1.328");
    expect(parseVersion("nothing")).toBeNull();
    expect(compareVersions("2.1.328", "2.1.330")).toBeLessThan(0);
    expect(compareVersions("2.1.330", "2.1.330")).toBe(0);
    expect(compareVersions("2.10.0", "2.9.9")).toBeGreaterThan(0);
  });
});

import { describe, expect, test } from "bun:test";
import { IdSchema } from "@kivobot/contracts";
import { CATALOG, MAC_APP_IDS } from "./catalog";
import { defaultLevelFor, effectFromHints, nextLevel } from "./effects";
import { contentText } from "./mcp-provider";
import { refreshAt, storeTokens } from "./oauth/access";
import { newState, sameState } from "./oauth/session";
import { keychainSecretStore } from "./secrets";
import { serverEnv, splitCommand } from "./upstream/command";
import { classifyFailure, SignInRequired } from "./upstream/errors";

describe("effect marks and levels (master plan 4.17)", () => {
  test("the server's hints give the effect", () => {
    expect(effectFromHints({ readOnlyHint: true })).toBe("read");
    expect(effectFromHints({ readOnlyHint: true, destructiveHint: true })).toBe("read");
    expect(effectFromHints({ readOnlyHint: false })).toBe("change");
    expect(effectFromHints({ destructiveHint: true })).toBe("change");
    expect(effectFromHints({ idempotentHint: true })).toBe("unknown");
    expect(effectFromHints(undefined)).toBe("unknown");
  });

  test("a read starts at Always allow, everything else at Ask first", () => {
    expect(defaultLevelFor("read")).toBe("always_allow");
    expect(defaultLevelFor("change")).toBe("ask_first");
    expect(defaultLevelFor("unknown")).toBe("ask_first");
    expect(defaultLevelFor("read", true)).toBe("ask_first");
  });

  test("a level the user never moved follows a new mark; a chosen one stays", () => {
    const stored = { level: "always_allow" as const, effect: "read" as const };
    expect(nextLevel({ stored, effect: "change", alwaysAsk: false })).toBe("ask_first");
    const chosen = { level: "always_allow" as const, effect: "change" as const };
    expect(nextLevel({ stored: chosen, effect: "change", alwaysAsk: false })).toBe("always_allow");
    expect(nextLevel({ stored: chosen, effect: "change", alwaysAsk: true })).toBe("ask_first");
    const blocked = { level: "blocked" as const, effect: "read" as const };
    expect(nextLevel({ stored: blocked, effect: "change", alwaysAsk: false })).toBe("blocked");
  });
});

describe("the catalogue data", () => {
  test("ids are unique and valid, and only Mac apps have no server", () => {
    const ids = CATALOG.map((a) => a.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const app of CATALOG) {
      expect(IdSchema.safeParse(app.id).success).toBe(true);
      expect(app.serverUrl === null).toBe(app.kind === "mac");
      expect(app.summary.endsWith(".")).toBe(true);
    }
    expect(MAC_APP_IDS).toEqual(["notes", "reminders", "calendar", "contacts", "mail", "messages"]);
  });
});

describe("custom commands", () => {
  test("words split like a shell would, without running one", () => {
    expect(splitCommand("npx -y @acme/server")).toEqual(["npx", "-y", "@acme/server"]);
    expect(splitCommand(`"/Applications/My App/bin/srv" --name 'a b' x\\ y`)).toEqual([
      "/Applications/My App/bin/srv",
      "--name",
      "a b",
      "x y",
    ]);
    expect(splitCommand(`echo "say \\"hi\\"" '$HOME' ; rm`)).toEqual([
      "echo",
      'say "hi"',
      "$HOME",
      ";",
      "rm",
    ]);
    expect(splitCommand(`a "" b`)).toEqual(["a", "", "b"]);
    expect(() => splitCommand("   ")).toThrow("empty");
    expect(() => splitCommand(`npx "open`)).toThrow("not closed");
  });

  test("a custom server sees only a few plain variables", () => {
    const env = serverEnv({
      PATH: "/usr/bin",
      HOME: "/Users/x",
      ANTHROPIC_API_KEY: "sk-ant-secret",
      KIVOBOT_DATA_DIR: "/tmp/k",
    });
    expect(env).toEqual({ PATH: "/usr/bin", HOME: "/Users/x" });
  });
});

describe("token timing", () => {
  test("a token refreshes five minutes early, or at half-life when shorter", () => {
    const hour = storeTokens(
      { access_token: "a", token_type: "Bearer", expires_in: 3600 },
      0,
      null,
    );
    expect(refreshAt(hour)).toBe(3_600_000 - 300_000);
    const short = storeTokens({ access_token: "a", token_type: "Bearer", expires_in: 60 }, 0, null);
    expect(refreshAt(short)).toBe(30_000);
    const forever = storeTokens({ access_token: "a", token_type: "Bearer" }, 0, null);
    expect(refreshAt(forever)).toBeNull();
  });

  test("an answer without a refresh token keeps the one before", () => {
    const before = storeTokens(
      { access_token: "a", token_type: "Bearer", refresh_token: "r1" },
      0,
      null,
    );
    const after = storeTokens({ access_token: "b", token_type: "Bearer" }, 10, before);
    expect(after.refresh_token).toBe("r1");
  });

  test("state values are long, random, and compared exactly", () => {
    const a = newState();
    expect(a.length).toBe(43);
    expect(a).not.toBe(newState());
    expect(sameState(a, a)).toBe(true);
    expect(sameState(a, `${a}x`)).toBe(false);
    expect(sameState(a, newState())).toBe(false);
  });
});

describe("failures", () => {
  test("a refused sign-in is auth, a refused connection is the network", () => {
    expect(classifyFailure(new SignInRequired())).toBe("auth");
    expect(classifyFailure(Object.assign(new Error("x"), { code: "ConnectionRefused" }))).toBe(
      "network",
    );
  });

  test("non-text content is named, not dropped", () => {
    expect(
      contentText([
        { type: "text", text: "one" },
        { type: "image", data: "...", mimeType: "image/png" },
        { type: "resource_link", uri: "https://x.example/a" },
      ]),
    ).toBe("one\n[image]\n[link: https://x.example/a]");
  });
});

// Writes and deletes one throwaway Keychain item. Run with KIVO_LIVE_KEYCHAIN=1.
describe.if(process.env.KIVO_LIVE_KEYCHAIN === "1")("the Keychain (live)", () => {
  test("set, get, and delete a throwaway item", async () => {
    const store = keychainSecretStore("KivoBot tests");
    const name = `t19-live-${Date.now()}`;
    const value = `throwaway-${"x".repeat(3000)}`;
    try {
      await store.set(name, value);
      expect(await store.get(name)).toBe(value);
    } finally {
      await store.delete(name);
    }
    expect(await store.get(name)).toBeNull();
    await store.delete(name);
  });
});

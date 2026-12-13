import { describe, expect, test } from "bun:test";
import { KEY_VARS, stripKeyVars } from "./env";

describe("stripKeyVars", () => {
  const env = {
    PATH: "/usr/bin",
    HOME: "/Users/dev",
    ANTHROPIC_API_KEY: "a",
    ANTHROPIC_AUTH_TOKEN: "b",
    OPENAI_API_KEY: "c",
    CODEX_API_KEY: "d",
    EMPTY: undefined,
  };

  test("removes the four API-key variables and undefined entries", () => {
    expect(stripKeyVars(env)).toEqual({ PATH: "/usr/bin", HOME: "/Users/dev" });
  });

  test("keeps the keys for an API-key connection", () => {
    const out = stripKeyVars(env, { keepKeys: true });
    for (const name of KEY_VARS) expect(out[name]).toBeDefined();
    expect("EMPTY" in out).toBe(false);
  });

  test("does not change its input", () => {
    const copy = { ...env };
    stripKeyVars(env);
    expect(env).toEqual(copy);
  });
});

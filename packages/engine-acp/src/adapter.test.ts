import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { examples } from "@kivobot/contracts/examples";
import { stripKeyVars } from "@kivobot/engine-kit/process";
import { createAcpAdapter, createAcpAdapters } from "./adapter";
import { PRESET_IDS, PRESETS } from "./presets";
import { probe } from "./probe";
import { makeFakeBinary } from "./testing/fake-binary";

const dir = mkdtempSync(join(tmpdir(), "kivo-acp-adapter-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** A fake `opencode` that prints a version and a model list. */
function fakeOpenCode(models: string, modelsExit = 0): string {
  const path = join(dir, `opencode-${Math.random().toString(36).slice(2)}`);
  writeFileSync(
    path,
    `#!/bin/sh
case "$1" in
  --version) echo "1.19.5" ;;
  models) printf '%s' "${models}"; exit ${modelsExit} ;;
  *) exit 1 ;;
esac
`,
  );
  chmodSync(path, 0o755);
  return path;
}

const target = (preset: string, override: string | null) => ({
  preset,
  path: process.env.PATH ?? "",
  binaryPathOverride: override,
  env: stripKeyVars(process.env),
  timeoutMs: 10_000,
});

describe("presets", () => {
  test("each preset is data with its command, sign-in, and install steps", () => {
    expect(PRESET_IDS).toEqual([
      "opencode",
      "cursor",
      "grok",
      "gemini",
      "goose",
      "qwen",
      "kimi",
      "copilot",
      "kiro",
      "antigravity",
      "hermes",
      "custom",
    ]);
    expect(PRESETS.opencode.signIn).toEqual(["opencode", "auth", "login"]);
    expect(PRESETS.cursor.command).toBe("agent");
    expect(PRESETS.cursor.subcommand).toEqual(["acp"]);
    expect(PRESETS.cursor.args({} as never)).toEqual([]);
    expect(PRESETS.grok.subcommand).toEqual(["agent", "stdio"]);
    for (const id of PRESET_IDS) expect(PRESETS[id].installSteps.length).toBeGreaterThan(0);
    expect(PRESETS.opencode.tested).toBe(true);
    expect(PRESETS.cursor.tested).toBe(false);
    expect(PRESETS.grok.tested).toBe(false);
  });

  test("signInCommand uses the connection's binary", () => {
    const adapters = createAcpAdapters();
    const connection = { ...examples.connection, kind: "acp" as const, binaryPath: "/x/opencode" };
    expect(adapters.opencode.signInCommand(connection)).toEqual({
      argv: ["/x/opencode", "auth", "login"],
    });
    expect(adapters.cursor.signInCommand({ ...connection, binaryPath: null })).toEqual({
      argv: ["agent", "login"],
    });
  });
});

describe("OpenCode probe", () => {
  test("free models and no key: connected, billing free", async () => {
    const bin = fakeOpenCode("opencode/beam-free\nopencode/big-pickle\n");
    const result = await probe(target("opencode", bin));
    expect(result).toMatchObject({
      label: "OpenCode",
      binaryPath: bin,
      version: "1.19.5",
      state: "connected",
      billing: "free",
      signInMethod: null,
      planLabel: null,
      error: null,
    });
  });

  test("an empty model list: needs sign-in", async () => {
    const result = await probe(target("opencode", fakeOpenCode("")));
    expect(result.state).toBe("needs_sign_in");
  });

  test("a failing model list: error", async () => {
    const result = await probe(target("opencode", fakeOpenCode("", 1)));
    expect(result.state).toBe("error");
  });

  test("not installed", async () => {
    const result = await probe(target("opencode", join(dir, "missing")));
    expect(result).toMatchObject({ state: "not_installed", binaryPath: null });
  });

  test("listModels reads the list at call time", async () => {
    let list = "opencode/a-free\n";
    const bin = join(dir, "opencode-live");
    const write = () =>
      writeFileSync(bin, `#!/bin/sh\n[ "$1" = models ] && printf '%s' "${list}"\n`);
    write();
    chmodSync(bin, 0o755);
    const adapter = createAcpAdapter({ preset: "opencode" });
    const connection = { ...examples.connection, kind: "acp" as const, binaryPath: bin };
    expect((await adapter.listModels(connection)).map((m) => m.id)).toEqual(["opencode/a-free"]);
    list = "opencode/b-free\nollama/q\n";
    write();
    expect((await adapter.listModels(connection)).map((m) => [m.id, m.tags])).toEqual([
      ["opencode/b-free", ["free", "experimental"]],
      ["ollama/q", ["local"]],
    ]);
  });
});

describe("probe of a preset through ACP (scripted fake agent)", () => {
  test("signed in: connected; auth required: needs sign-in", async () => {
    const fake = makeFakeBinary();
    try {
      const ok = await probe(target("grok", fake.path));
      expect(ok).toMatchObject({ label: "Grok Build", version: "0.0.1", state: "connected" });
      const locked = await probe({
        ...target("cursor", fake.path),
        env: { ...stripKeyVars(process.env), FAKE_ACP_AUTH: "never", FAKE_ACP_OUT: fake.out },
      });
      expect(locked).toMatchObject({ label: "Cursor CLI", state: "needs_sign_in", error: null });
      // A probe opens a session with no KivoBot server and never calls authenticate.
      const news = fake
        .records()
        .map((r) => r.in as { method?: string; params?: { mcpServers?: unknown } } | undefined)
        .filter((m) => m?.method === "session/new" || m?.method === "authenticate");
      expect(news.length).toBe(1);
      expect(news.every((m) => m?.method === "session/new")).toBe(true);
      expect(
        news.every((m) => Array.isArray(m?.params?.mcpServers) && m.params.mcpServers.length === 0),
      ).toBe(true);
    } finally {
      fake.remove();
    }
  });
});

describe("probe of a version with no ACP command", () => {
  /** A fake `agy`: help on stderr, and `acp` hangs the way Antigravity CLI 1.0.3 does. */
  function fakeAgy(withAcp: boolean): string {
    const path = join(dir, `agy-${Math.random().toString(36).slice(2)}`);
    const acpLine = withAcp ? "  acp             Run as an ACP agent\n" : "";
    writeFileSync(
      path,
      `#!/bin/sh
case "$1" in
  --version) echo "1.0.3" ;;
  --help) printf 'Usage of agy:\\n  -c  Continue\\n\\nAvailable subcommands:\\n${acpLine}  help            Show help\\n  update          Update CLI\\n' >&2 ;;
  acp) sleep 30 ;;
  *) exit 1 ;;
esac
`,
    );
    chmodSync(path, 0o755);
    return path;
  }

  test("Antigravity without `acp` in its help: an error in words, at once, no handshake", async () => {
    const started = Date.now();
    const result = await probe(target("antigravity", fakeAgy(false)));
    expect(Date.now() - started).toBeLessThan(5_000);
    expect(result.state).toBe("error");
    expect(result.version).toBe("1.0.3");
    expect(result.error).toBe(
      "Antigravity CLI 1.0.3 has no ACP mode yet, so KivoBot cannot use it. Update it, then press Check again.",
    );
  });

  test("Antigravity that lists `acp`: the check passes and the handshake runs", async () => {
    // The fake's `acp` hangs, so the handshake runs into the (short) time limit instead of
    // stopping at the help check.
    const result = await probe({ ...target("antigravity", fakeAgy(true)), timeoutMs: 1_500 });
    expect(result.error ?? "").not.toContain("has no ACP mode");
  });
});

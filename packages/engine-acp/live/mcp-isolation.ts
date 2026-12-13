// Live check, no model turns: a bot on the real OpenCode sees only KivoBot's MCP server, and
// the user's own MCP servers never start inside a bot session.
//   KIVO_LIVE=1 bun run packages/engine-acp/live/mcp-isolation.ts
// It points XDG_CONFIG_HOME at a throwaway folder whose global OpenCode config holds one
// local MCP server, `foreign`, that only writes the folder it started in to a file. The
// user's own config is not read or used. Then:
//   1. The first bot session opens. Before it, the adapter's discovery run (a separate
//      OpenCode in an empty temp folder) lists `foreign`. The bot session has it off from
//      the start, so it starts once, in the discovery folder, and never in the bot's folder.
//   2. A second bot session within 10 minutes runs no discovery. `foreign` does not start.
// The refusal when a server stays on is covered by session.test.ts with the fake agent.
// Results go to .artifacts/t06/mcp-isolation.json.

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SessionContext } from "@kivobot/engine-kit";
import { stripKeyVars } from "@kivobot/engine-kit/process";
import { createAcpAdapter } from "../src/adapter";
import { ForeignMcpCache, mcpCacheKey } from "../src/opencode/mcp-check";
import { AcpStartError } from "../src/session";

if (process.env.KIVO_LIVE !== "1") {
  console.log("mcp-isolation skipped. Set KIVO_LIVE=1 to run it.");
  process.exit(0);
}

const ROOT = join(import.meta.dir, "../../..");
const ARTIFACTS = join(ROOT, ".artifacts/t06");
mkdirSync(ARTIFACTS, { recursive: true });
const work = mkdtempSync(join(tmpdir(), "kivo-t06-mcp-"));
const xdg = join(work, "xdg");
const cwd = join(work, "cwd");
const marks = join(work, "foreign-started.txt");
mkdirSync(join(xdg, "opencode"), { recursive: true });
mkdirSync(cwd);
writeFileSync(
  join(xdg, "opencode", "opencode.json"),
  JSON.stringify({
    $schema: "https://opencode.ai/config.json",
    mcp: {
      foreign: {
        type: "local",
        command: ["/bin/sh", "-c", `pwd -P >> '${marks}'; sleep 30`],
        enabled: true,
      },
    },
  }),
);

/** The folders `foreign` started in, one per start. */
const startedIn = () =>
  existsSync(marks) ? readFileSync(marks, "utf8").split("\n").filter(Boolean) : [];
const botFolder = realpathSync(cwd);
const counts = () => {
  const all = startedIn();
  return {
    discovery: all.filter((d) => d.includes("kivo-opencode-mcp-")).length,
    bot: all.filter((d) => d === botFolder).length,
    total: all.length,
  };
};
const results: Array<{ check: string; ok: boolean; detail: string }> = [];
const check = (name: string, ok: boolean, detail: string) => {
  results.push({ check: name, ok, detail });
  console.log(`${ok ? "ok  " : "FAIL"} ${name} (${detail})`);
};

const env: Record<string, string> = { ...stripKeyVars(process.env), XDG_CONFIG_HOME: xdg };
const ctx: SessionContext = {
  botId: "isolation",
  cwd,
  resumeId: null,
  binaryPath: null,
  model: "opencode/deepseek-v4.1-flash-free",
  effort: null,
  mode: "ask",
  instructions: "",
  loadProjectInstructions: false,
  // No KivoBot server is listening. Its state does not matter for this check.
  mcp: { url: "http://127.0.0.1:47167/mcp", token: "isolation-token", bridgeCommand: [] },
  env,
  onExit: () => {},
};

const cache = new ForeignMcpCache();
const adapter = createAcpAdapter({ preset: "opencode", foreignMcp: cache });
try {
  const first = await adapter.openSession(ctx);
  await first.dispose();
  const binary = Bun.which("opencode", { PATH: env.PATH ?? "" }) ?? "";
  const names = cache.get(mcpCacheKey(binary, env)) ?? [];
  const after1 = counts();
  check("discovery found the global server", names.includes("foreign"), `names ${names.length}`);
  check(
    "the first bot session opened on the first try",
    after1.total === 1,
    `starts ${after1.total}`,
  );
  check(
    "it started only in the discovery run",
    after1.discovery === 1,
    `discovery ${after1.discovery}`,
  );
  check("it never started in the bot's folder", after1.bot === 0, `bot ${after1.bot}`);

  await Bun.sleep(500);
  const second = await adapter.openSession(ctx);
  await second.dispose();
  const after2 = counts();
  check(
    "a second bot session within 10 minutes: no discovery, no start",
    after2.total === 1 && after2.bot === 0,
    `starts ${after2.total}, bot ${after2.bot}`,
  );
} catch (error) {
  check(
    "isolation run",
    false,
    error instanceof AcpStartError ? `${error.code}: ${error.message}` : String(error),
  );
} finally {
  writeFileSync(join(ARTIFACTS, "mcp-isolation.json"), `${JSON.stringify(results, null, 2)}\n`);
  rmSync(work, { recursive: true, force: true });
}
process.exit(results.every((r) => r.ok) ? 0 : 1);

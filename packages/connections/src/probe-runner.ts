// Runs one engine probe in its own process, for `subprocessProbe` in probe.ts.
// Reads {kind, preset, target} as JSON on stdin and prints one line: {result} or {error}.
// Before it exits it ends every process the probe left behind, so nothing outlives it.

import type { EngineKind } from "@kivobot/contracts";
import { createAcpAdapters, isPresetId } from "@kivobot/engine-acp";
import { createClaudeAdapter } from "@kivobot/engine-claude";
import { codexAdapter } from "@kivobot/engine-codex";
import type { EngineAdapter, ProbeTarget } from "@kivobot/engine-kit";
import { killDescendants } from "./proctree";

interface Request {
  kind: EngineKind;
  preset: string | null;
  target: ProbeTarget;
}

function adapterFor(kind: EngineKind, preset: string | null): EngineAdapter | null {
  if (kind === "claude") return createClaudeAdapter();
  if (kind === "codex") return codexAdapter;
  if (kind === "acp" && isPresetId(preset)) return createAcpAdapters()[preset];
  return null;
}

// If the daemon dies, end the probe and exit rather than run on as an orphan.
const parent = process.ppid;
setInterval(() => {
  if (process.ppid === parent) return;
  void killDescendants(process.pid, { graceMs: 200 }).finally(() => process.exit(1));
}, 500).unref();

let line: string;
try {
  const request = JSON.parse(await new Response(Bun.stdin.stream()).text()) as Request;
  const adapter = adapterFor(request.kind, request.preset);
  if (!adapter) throw new Error(`No adapter for ${request.kind}.`);
  line = JSON.stringify({ result: await adapter.probe(request.target) });
} catch (error) {
  const code = (error as { code?: unknown })?.code;
  line = JSON.stringify({
    error: {
      message: error instanceof Error ? error.message : String(error),
      code: typeof code === "string" ? code : null,
    },
  });
}
await killDescendants(process.pid, { graceMs: 500 });
process.stdout.write(`${line}\n`, () => process.exit(0));

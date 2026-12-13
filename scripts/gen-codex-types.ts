// Generates the Codex app-server types the Codex adapter uses.
//
// Runs `codex app-server generate-ts` into a temporary folder (about 789 files), then copies
// only the files the adapter needs: the roots below and everything they import.
// The result goes to packages/engine-codex/src/generated/, with the Codex version in
// CODEX_VERSION.txt and version.ts.
//
// Usage: bun run scripts/gen-codex-types.ts [path-to-codex]

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, normalize, relative } from "node:path";

/** The generated files the adapter imports, relative to the output folder, without ".ts". */
export const ROOTS = [
  "InitializeParams",
  "InitializeResponse",
  "RequestId",
  "ServerRequest",
  "v2/GetAccountResponse",
  "v2/ModelListParams",
  "v2/ModelListResponse",
  "v2/ListMcpServerStatusParams",
  "v2/ListMcpServerStatusResponse",
  "v2/ThreadStartParams",
  "v2/ThreadStartResponse",
  "v2/ThreadResumeParams",
  "v2/ThreadResumeResponse",
  "v2/TurnStartParams",
  "v2/TurnStartResponse",
  "v2/TurnInterruptParams",
  "v2/CommandExecutionRequestApprovalResponse",
  "v2/FileChangeRequestApprovalResponse",
  "v2/PermissionsRequestApprovalResponse",
  "v2/ToolRequestUserInputResponse",
  "v2/McpServerElicitationRequestResponse",
  "v2/ItemStartedNotification",
  "v2/ItemCompletedNotification",
  "v2/AgentMessageDeltaNotification",
  "v2/ReasoningSummaryTextDeltaNotification",
  "v2/CommandExecutionOutputDeltaNotification",
  "v2/FileChangePatchUpdatedNotification",
  "v2/McpToolCallProgressNotification",
  "v2/TurnStartedNotification",
  "v2/TurnCompletedNotification",
  "v2/TurnPlanUpdatedNotification",
  "v2/ThreadTokenUsageUpdatedNotification",
  "v2/AccountRateLimitsUpdatedNotification",
  "v2/ErrorNotification",
  "v2/McpServerStatusUpdatedNotification",
  "v2/ServerRequestResolvedNotification",
];

const IMPORT = /from\s+"(\.{1,2}\/[^"]+)"/g;

/** Every file reachable from `roots` through relative imports, as paths without ".ts". */
export function importClosure(dir: string, roots: string[]): string[] {
  const seen = new Set<string>();
  const queue = [...roots];
  while (queue.length > 0) {
    const name = queue.pop() as string;
    if (seen.has(name)) continue;
    const file = join(dir, `${name}.ts`);
    if (!existsSync(file)) throw new Error(`gen-codex-types: ${name}.ts is not in the output`);
    seen.add(name);
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(IMPORT)) {
      const target = normalize(join(dirname(name), match[1] as string));
      queue.push(target.replace(/\.ts$/, ""));
    }
  }
  return [...seen].sort();
}

async function main(): Promise<void> {
  const codex = process.argv[2] ?? Bun.which("codex");
  if (!codex) throw new Error("gen-codex-types: codex is not on PATH");
  const version = (await run([codex, "--version"])).trim().replace(/^codex-cli\s+/, "");
  const temp = mkdtempSync(join(tmpdir(), "kivobot-codex-ts-"));
  try {
    await run([codex, "app-server", "generate-ts", "--out", temp]);
    const files = importClosure(temp, ROOTS);
    const out = join(import.meta.dir, "..", "packages", "engine-codex", "src", "generated");
    rmSync(out, { recursive: true, force: true });
    mkdirSync(out, { recursive: true });
    for (const name of files) {
      const target = join(out, `${name}.ts`);
      mkdirSync(dirname(target), { recursive: true });
      cpSync(join(temp, `${name}.ts`), target);
    }
    writeFileSync(join(out, "CODEX_VERSION.txt"), `codex-cli ${version}\n`);
    writeFileSync(
      join(out, "version.ts"),
      `// Written by scripts/gen-codex-types.ts. The Codex version these types came from.\nexport const CODEX_TYPES_VERSION = ${JSON.stringify(version)};\n`,
    );
    console.log(
      `gen-codex-types: codex-cli ${version}, kept ${files.length} files in ${relative(process.cwd(), out)}`,
    );
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

async function run(argv: string[]): Promise<string> {
  const proc = Bun.spawn(argv, { stdout: "pipe", stderr: "pipe", stdin: "ignore" });
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ]);
  if (code !== 0) throw new Error(`${argv.join(" ")} exited with ${code}: ${err.slice(-500)}`);
  return out;
}

if (import.meta.main) await main();

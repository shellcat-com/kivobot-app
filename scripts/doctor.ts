// `bun run doctor`: a health report for this machine. It prints the OS, the Bun
// version, each engine's path, version, and sign-in state, the data folder, a database
// integrity check, and free memory.
//
// It prints nothing that names a person: no email, organisation, account id, token, user
// name, or computer name. Paths under the home folder start with ~. Every line passes
// through the same redaction the connections service uses.
//
// Engine checks are the adapters' own probes, run as the daemon runs them: each in its own
// process, with API-key variables removed, and with no model request. KivoBot never reads an
// engine's credential files, and neither does this script.
//
// Usage: bun run doctor [--data <folder>]. KIVOBOT_DATA_DIR also sets the data folder.

import { Database } from "bun:sqlite";
import { existsSync, readFileSync, statSync } from "node:fs";
import { freemem, homedir, loadavg, release, totalmem } from "node:os";
import { join, resolve } from "node:path";
import { engineEnv } from "../apps/daemon/src/engine-env";
import { createEngineRegistry } from "../apps/daemon/src/engines";
import {
  BUILD_CATALOG,
  PROBE_TIMEOUT_MS,
  redact,
  resolvePath,
  subprocessProbe,
} from "../packages/connections/src/index";
import type { Connection } from "../packages/contracts/src/index";
import { defaultDataDir } from "../packages/engine-kit/src/platform/index";

const lines: string[] = [];
function out(line = ""): void {
  const safe = redact(tilde(line));
  lines.push(safe);
  console.log(safe);
}

function tilde(text: string): string {
  const home = homedir();
  return text.split(home).join("~");
}

function run(cmd: string[]): string | null {
  try {
    const proc = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "ignore" });
    return proc.exitCode === 0 ? proc.stdout.toString().trim() : null;
  } catch {
    return null;
  }
}

function gb(bytes: number): string {
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}

function dataFolder(): string {
  const flag = process.argv.indexOf("--data");
  const fromFlag = flag > -1 ? process.argv[flag + 1] : undefined;
  return resolve(fromFlag ?? process.env.KIVOBOT_DATA_DIR ?? defaultDataDir());
}

function linuxOsName(): string | null {
  if (process.platform !== "linux" || !existsSync("/etc/os-release")) return null;
  try {
    const text = readFileSync("/etc/os-release", "utf8");
    const match = /^PRETTY_NAME="?([^"\n]+)"?$/m.exec(text);
    return match?.[1] ?? null;
  } catch {
    return null;
  }
}

function availableMemoryBytes(): number | null {
  if (process.platform === "darwin") {
    const pageSize = Number(run(["sysctl", "-n", "hw.pagesize"]) ?? 16384);
    const vm = run(["vm_stat"]);
    if (!vm) return null;
    const pages = (name: string) => Number(new RegExp(`${name}:\\s+(\\d+)`).exec(vm)?.[1] ?? 0);
    // Free plus inactive and purgeable pages: what macOS can hand out without swapping.
    return (pages("Pages free") + pages("Pages inactive") + pages("Pages purgeable")) * pageSize;
  }
  if (process.platform === "linux" && existsSync("/proc/meminfo")) {
    try {
      const meminfo = readFileSync("/proc/meminfo", "utf8");
      const match = /^MemAvailable:\s+(\d+)\s+kB$/m.exec(meminfo);
      if (match?.[1]) return Number(match[1]) * 1024;
    } catch {
      return null;
    }
  }
  return null;
}

// --- System
out("KivoBot doctor");
out();
out("System");
const macVersion = process.platform === "darwin" ? run(["sw_vers", "-productVersion"]) : null;
const osLabel = macVersion ? `macOS ${macVersion}` : (linuxOsName() ?? process.platform);
out(`  OS: ${osLabel} (kernel ${release()}, ${process.arch})`);
out(`  Bun: ${Bun.version}`);
const available = availableMemoryBytes();
out(
  `  Memory: ${gb(totalmem())} in total, ${gb(freemem())} free${available === null ? "" : `, about ${gb(available)} available`}`,
);
if (process.platform !== "win32") {
  const [l1 = 0, l5 = 0, l15 = 0] = loadavg();
  out(`  Load: ${l1.toFixed(2)} ${l5.toFixed(2)} ${l15.toFixed(2)}`);
}

// --- Engines
out();
out("Engines");
const path = await resolvePath();
const registry = createEngineRegistry({ dev: false, mockDelayScale: 1 });
const env = engineEnv();
for (const entry of BUILD_CATALOG) {
  const connection = {
    id: entry.id,
    kind: entry.kind,
    preset: entry.preset,
    label: entry.label,
  } as Connection;
  const adapter = registry.adapterFor(connection);
  if (!adapter) {
    out(`  ${entry.label}: no adapter in this build`);
    continue;
  }
  const probe = subprocessProbe(adapter, connection, {
    preset: entry.preset,
    path,
    binaryPathOverride: null,
    env: { ...env, PATH: path },
    timeoutMs: PROBE_TIMEOUT_MS,
  });
  const timer = setTimeout(() => void probe.cancel(), PROBE_TIMEOUT_MS + 2_000);
  try {
    const found = await probe.result;
    const state = {
      connected: "signed in",
      needs_sign_in: "not signed in",
      not_installed: "not installed",
      error: "error",
    }[found.state];
    out(`  ${found.label}: ${state}`);
    if (found.binaryPath) out(`    path: ${found.binaryPath}`);
    if (found.version) out(`    version: ${found.version}`);
    if (found.signInMethod) out(`    sign-in: ${found.signInMethod}`);
    if (found.planLabel) out(`    plan: ${found.planLabel}`);
    out(`    billing: ${found.billing}`);
    if (found.error) out(`    error: ${found.error}`);
  } catch (error) {
    out(
      `  ${entry.label}: the check failed. ${error instanceof Error ? error.message : String(error)}`,
    );
  } finally {
    clearTimeout(timer);
  }
}

// --- Data
out();
out("Data");
const folder = dataFolder();
out(`  Folder: ${folder}${existsSync(folder) ? "" : " (not created yet)"}`);
const lockFile = join(folder, "kivobotd.lock");
if (existsSync(lockFile)) {
  const pid = Number(/\d+/.exec(readFileSync(lockFile, "utf8"))?.[0] ?? 0);
  let alive = false;
  try {
    process.kill(pid, 0);
    alive = pid > 0;
  } catch {
    alive = false;
  }
  out(
    `  Daemon: ${alive ? `running, pid ${pid}` : "not running (a lock was left behind; the next start takes it over)"}`,
  );
} else {
  out("  Daemon: not running");
}
const dbFile = join(folder, "kivobot.db");
if (!existsSync(dbFile)) {
  out("  Database: none yet");
} else {
  out(`  Database: ${(statSync(dbFile).size / 1024 ** 2).toFixed(1)} MB`);
  try {
    // Read only, so it is safe while the daemon runs.
    const db = new Database(dbFile, { readonly: true });
    const integrity = db.query("PRAGMA integrity_check").all() as Array<{
      integrity_check: string;
    }>;
    const ok = integrity.length === 1 && integrity[0]?.integrity_check === "ok";
    out(`  Integrity: ${ok ? "ok" : `problems found (${integrity.length})`}`);
    if (!ok) for (const row of integrity.slice(0, 5)) out(`    ${row.integrity_check}`);
    const version = db.query("SELECT value FROM meta WHERE key = 'schema_version'").get() as {
      value: string;
    } | null;
    if (version) out(`  Schema version: ${version.value}`);
    const count = (table: string) =>
      (db.query(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;
    out(`  Bots: ${count("bots")}, runs: ${count("runs")}, chat items: ${count("items")}`);
    db.close();
  } catch (error) {
    out(
      `  Integrity: could not open the database. ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

out();
const unsafe = lines.filter((line) => line.includes("[removed]"));
if (unsafe.length > 0)
  out(`Note: ${unsafe.length} line(s) had something that looked private, and it was removed.`);

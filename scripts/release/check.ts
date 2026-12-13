// `bun run release:check`: everything a release needs, in one command, with a pass/fail table
// (T56). It runs the checks and the browser tests, builds the app and the DMG, opens the DMG
// read-only and runs the app smoke test on a copy taken out of it, then checks the signature,
// versions, files that must not ship, third-party licences and sizes.
//
// It builds and checks only. It never signs with an Apple identity, never notarises, and never
// uploads, tags or publishes anything.
//
// Options: --port <n> (default 47660; app:smoke also uses n+1 and n+2),
//          --skip <name,...> (for trying the script; a skipped step makes the result incomplete).
// Reports go to .artifacts/release/<version>/.

import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, join } from "node:path";
import { APP_PATH, BUN_VERSION, DMG_DIR } from "../../apps/desktop/src/app-build";
import { attach, detach, findDmg, isMounted, READ_ME_NAME } from "../../apps/desktop/src/dmg";
import { cargoBin } from "../../apps/desktop/src/tauri";
import {
  cargoLicences,
  LICENCE_EXCEPTIONS,
  type Licensed,
  licencesMarkdown,
  npmLicences,
  sortLicences,
} from "./licences";
import { type Hit, scanBundle, scanDmgRoot } from "./scan";
import { changelogHas, checkVersions, readVersions } from "./versions";

const repoRoot = join(import.meta.dir, "..", "..");

/** Size budgets: about a quarter above 0.1.0 (T56 measured the app at 84.3 MB, the DMG at 21.0). */
export const BUDGET_MB = { app: 105, dmg: 27 };

/**
 * What is inside the compiled daemon besides our code. Bun links WebKit's JavaScriptCore
 * statically, and JavaScriptCore is LGPL-2.1.
 */
const RUNTIME: Licensed[] = [
  { kind: "runtime", name: "bun", version: BUN_VERSION, licence: "MIT" },
  { kind: "runtime", name: "JavaScriptCore (in bun)", version: BUN_VERSION, licence: "LGPL-2.1" },
];

/** What the DMG shows at its top level. scan.ts lists the hidden files it may also hold. */
const DMG_TOP = ["Applications", "KivoBot.app", READ_ME_NAME];

// --- options and output ---------------------------------------------------------------------

function option(name: string): string | null {
  const at = process.argv.indexOf(name);
  return at === -1 ? null : (process.argv[at + 1] ?? null);
}
const port = Number(option("--port") ?? 47660);
const skip = new Set((option("--skip") ?? "").split(",").filter(Boolean));

type Result = "pass" | "FAIL" | "skip" | "info";
interface Row {
  name: string;
  result: Result;
  detail: string;
  seconds: number;
}
const rows: Row[] = [];

const versionNow = readVersions(repoRoot)[0]?.version ?? "unknown";
const outDir = join(repoRoot, ".artifacts", "release", versionNow);
const logDir = join(outDir, "logs");
mkdirSync(logDir, { recursive: true });

const mb = (bytes: number) => bytes / 1024 / 1024;
function folderBytes(path: string): number {
  const info = lstatSync(path);
  if (!info.isDirectory()) return info.size;
  return readdirSync(path).reduce((sum, name) => sum + folderBytes(join(path, name)), 0);
}

/** Runs one step and records its row. A step throws to fail with that message. */
async function step(
  name: string,
  body: () => Promise<{ result: Result; detail: string }> | { result: Result; detail: string },
  needs: string[] = [],
): Promise<boolean> {
  const started = performance.now();
  const finish = (result: Result, detail: string) => {
    const seconds = (performance.now() - started) / 1000;
    rows.push({ name, result, detail, seconds });
    console.log(`${result.padEnd(4)} ${name}: ${detail}`);
    return result === "pass" || result === "info";
  };
  if (skip.has(name)) return finish("skip", "skipped with --skip");
  const blocked = needs.filter((n) => !rows.some((r) => r.name === n && r.result === "pass"));
  if (blocked.length > 0) return finish("skip", `needs ${blocked.join(", ")}`);
  console.log(`\n== ${name}`);
  try {
    const { result, detail } = await body();
    return finish(result, detail);
  } catch (error) {
    return finish("FAIL", (error as Error).message);
  }
}

/** heavy-lock.sh's exit code when another job kept the lock for its whole 15-minute wait. */
const LOCK_BUSY = 75;

/**
 * Runs a command with its output in logs/<name>.log. Fails with the log's last lines. A job
 * that gave up waiting for the heavy lock is tried again, up to 3 times in all.
 */
async function command(name: string, cmd: string[]): Promise<string> {
  const log = join(logDir, `${name}.log`);
  writeFileSync(log, "");
  for (let attempt = 1; ; attempt++) {
    appendFileSync(log, `$ ${cmd.join(" ")}\n`);
    console.log(`$ ${cmd.join(" ")}  (output: ${log})`);
    const proc = Bun.spawn(cmd, { cwd: repoRoot, stdout: "pipe", stderr: "pipe" });
    const pump = async (stream: ReadableStream<Uint8Array>) => {
      for await (const chunk of stream) appendFileSync(log, chunk);
    };
    await Promise.all([pump(proc.stdout), pump(proc.stderr), proc.exited]);
    const text = readFileSync(log, "utf8");
    if (proc.exitCode === 0) return text;
    if (proc.exitCode === LOCK_BUSY && attempt < 3 && text.includes("heavy-lock: waited")) {
      console.log("The heavy lock stayed busy. Waiting for it again.");
      continue;
    }
    const tail = text.trim().split("\n").slice(-3).join(" | ");
    throw new Error(`exit ${proc.exitCode}: ${tail}`);
  }
}

function sh(cmd: string[]): { code: number; out: string } {
  const r = Bun.spawnSync(cmd, { stdout: "pipe", stderr: "pipe" });
  return { code: r.exitCode, out: `${r.stdout.toString()}${r.stderr.toString()}`.trim() };
}

function plistValue(app: string, key: string): string {
  const r = sh([
    "/usr/libexec/PlistBuddy",
    "-c",
    `Print :${key}`,
    join(app, "Contents/Info.plist"),
  ]);
  return r.code === 0 ? r.out : "";
}

// --- the steps --------------------------------------------------------------------------------

console.log(`release:check for KivoBot ${versionNow}. Reports: ${outDir}`);

await step("versions match", () => {
  const found = readVersions(repoRoot);
  const { version, wrong } = checkVersions(found);
  const changelog = readFileSync(join(repoRoot, "CHANGELOG.md"), "utf8");
  const problems = wrong.map((w) => `${w.label} says ${w.version ?? "nothing"}`);
  if (!changelogHas(changelog, version)) problems.push(`CHANGELOG.md has no "## ${version}"`);
  if (problems.length > 0)
    throw new Error(`${version} in tauri.conf.json, but ${problems.join("; ")}`);
  return { result: "pass", detail: `${version} in ${found.length} places and CHANGELOG.md` };
});

await step("bun run check", async () => {
  const text = await command("check", ["bun", "run", "check"]);
  const tests = text.match(/(\d+) pass\s+(\d+) skip\s+(\d+) fail/) ?? text.match(/(\d+) pass/);
  return { result: "pass", detail: tests ? tests[0].replace(/\s+/g, " ") : "ok" };
});

await step("bun run e2e", async () => {
  const text = await command("e2e", ["bun", "run", "e2e"]).catch((error: Error) => {
    // Name the failed tests: the last lines of Playwright's output only count them.
    const log = readFileSync(join(logDir, "e2e.log"), "utf8");
    const failed = [...log.matchAll(/✘\s+\d+ (.*?) \(\d/g)].map((m) => m[1]);
    const counts = ["failed", "passed", "skipped", "did not run", "flaky"]
      .map((word) => log.match(new RegExp(`(\\d+) ${word}`))?.[0])
      .filter(Boolean);
    throw new Error(`${counts.join(", ")}. Failed: ${failed.join("; ") || error.message}`);
  });
  const passed = text.match(/(\d+) passed/)?.[0];
  const skipped = text.match(/(\d+) skipped/)?.[0];
  return { result: "pass", detail: [passed, skipped].filter(Boolean).join(", ") || "ok" };
});

let dmgPath = "";
await step("build app and DMG", async () => {
  const text = await command("dmg-build", ["bun", "run", "dmg:build"]);
  dmgPath = findDmg(DMG_DIR);
  const time = text.match(/Build time: (\d+ s)/)?.[1] ?? "?";
  return { result: "pass", detail: `${basename(dmgPath)} in ${time}` };
});

// The DMG is opened read-only and the app is copied out, as a user would do.
const temp = realpathSync(mkdtempSync(join(tmpdir(), "kivobot-release-")));
const mountPoint = join(temp, "mnt");
const copied = join(temp, "Applications", "KivoBot.app");
/** The scan of the whole mounted DMG, taken in "DMG contents" before it is detached. */
let dmgScan: { hits: Hit[]; files: number } | null = null;
/** The licence list, made in "third-party licences" for the two rows after it. */
let licensed: Licensed[] | null = null;

try {
  await step("DMG contents", () => {
    const verify = sh(["/usr/bin/hdiutil", "verify", "-quiet", dmgPath]);
    if (verify.code !== 0) throw new Error(`hdiutil verify: ${verify.out}`);
    attach(dmgPath, mountPoint, true);
    dmgScan = scanDmgRoot(mountPoint, homedir());
    const shown = readdirSync(mountPoint)
      .sort()
      .filter((n) => !n.startsWith("."));
    const problems: string[] = [];
    if (shown.join("|") !== DMG_TOP.join("|")) problems.push(`holds ${shown.join(", ")}`);
    const link = join(mountPoint, "Applications");
    if (!lstatSync(link).isSymbolicLink() || readlinkSync(link) !== "/Applications") {
      problems.push("Applications is not a link to /Applications");
    }
    const readMe = readFileSync(join(mountPoint, READ_ME_NAME), "utf8");
    for (const words of ["Open Anyway", "Privacy & Security", "paid Apple Developer account"]) {
      if (!readMe.includes(words)) problems.push(`the read-me does not say "${words}"`);
    }
    if (!readMe.includes(`KivoBot for Mac ${versionNow}`)) {
      problems.push("the read-me does not name the version");
    }
    if (problems.length > 0) throw new Error(problems.join("; "));
    mkdirSync(join(temp, "Applications"));
    const copy = sh(["/usr/bin/ditto", join(mountPoint, "KivoBot.app"), copied]);
    if (copy.code !== 0) throw new Error(`could not copy the app out: ${copy.out}`);
    detach(mountPoint);
    return {
      result: "pass",
      detail: `${shown.join(", ")}; read-me has the Open Anyway steps; app copied out, DMG detached`,
    };
  }, ["build app and DMG"]);

  await step("ad-hoc signature", () => {
    const problems: string[] = [];
    for (const [label, app] of [
      ["built", APP_PATH],
      ["from the DMG", copied],
    ] as const) {
      const verify = sh(["/usr/bin/codesign", "--verify", "--deep", "--strict", app]);
      if (verify.code !== 0) problems.push(`${label}: ${verify.out}`);
      const info = sh(["/usr/bin/codesign", "--display", "--verbose=2", app]).out;
      if (!info.includes("Signature=adhoc")) problems.push(`${label}: not signed ad hoc`);
      if (info.includes("Authority=")) problems.push(`${label}: signed with an identity`);
    }
    const daemon = sh(["/usr/bin/codesign", "--verify", join(copied, "Contents/MacOS/kivobotd")]);
    if (daemon.code !== 0) problems.push(`kivobotd: ${daemon.out}`);
    if (problems.length > 0) throw new Error(problems.join("; "));
    return {
      result: "pass",
      detail: "codesign --verify --deep --strict passes; Signature=adhoc, no Authority",
    };
  }, ["DMG contents"]);

  await step("Gatekeeper", () => {
    // Expected to refuse: no Developer ID and no notarisation. The read-me covers it.
    const r = sh(["/usr/sbin/spctl", "--assess", "--type", "execute", copied]);
    const said = r.out.split("\n")[0] ?? "";
    return {
      result: "info",
      detail:
        r.code === 0 ? `accepted: ${said}` : `refused, as expected without notarisation (${said})`,
    };
  }, ["DMG contents"]);

  await step("app version", () => {
    const short = plistValue(copied, "CFBundleShortVersionString");
    const build = plistValue(copied, "CFBundleVersion");
    const problems: string[] = [];
    if (short !== versionNow) problems.push(`Info.plist says ${short}`);
    if (build !== versionNow) problems.push(`CFBundleVersion is ${build}`);
    if (!basename(dmgPath).includes(`_${versionNow}_`))
      problems.push(`DMG is ${basename(dmgPath)}`);
    if (problems.length > 0) throw new Error(problems.join("; "));
    return { result: "pass", detail: `Info.plist and the DMG name say ${versionNow}` };
  }, ["DMG contents"]);

  await step("app:smoke on the DMG copy", async () => {
    const text = await command("app-smoke", [
      "bun",
      "run",
      "app:smoke",
      "--app",
      copied,
      "--port",
      String(port),
    ]);
    const summary = text.match(/app:smoke: .*/)?.[0] ?? "ok";
    return { result: "pass", detail: summary };
  }, ["DMG contents"]);

  await step("files that must not ship", () => {
    // Two scans: the whole DMG from its top (taken while it was mounted), and the copied app.
    if (dmgScan === null) throw new Error("the DMG was not scanned");
    const app = scanBundle(copied, homedir());
    const hits = [
      ...dmgScan.hits.map((h) => ({ ...h, path: `DMG: ${h.path}` })),
      ...app.hits.map((h) => ({ ...h, path: `app copy: ${h.path}` })),
    ];
    if (hits.length > 0) {
      const list = hits.slice(0, 8).map((h) => `${h.path} (${h.reason})`);
      throw new Error(`${hits.length} found: ${list.join("; ")}`);
    }
    return {
      result: "pass",
      detail:
        `${dmgScan.files} files in the DMG, ${app.files} in the copied app: no .env, keys, ` +
        "dev data, logs, update key, test files or home path; nothing extra at the top of the DMG",
    };
  }, ["DMG contents"]);

  await step("third-party licences", () => {
    const npm = npmLicences([join(repoRoot, "apps/daemon"), join(repoRoot, "apps/web")]);
    const crates = cargoLicences(join(repoRoot, "apps/desktop/src-tauri/Cargo.toml"), cargoBin);
    const all = [...npm.found, ...crates, ...RUNTIME];
    const file = join(outDir, "third-party-licences.md");
    writeFileSync(file, licencesMarkdown(all, `Third-party licences in KivoBot ${versionNow}`));
    licensed = all;
    const { excepted, toCheck, notes } = sortLicences(all);
    const problems = [
      ...npm.missing.map((m) => `not installed: ${m}`),
      ...toCheck.map((p) => `${p.name} ${p.version}: ${p.licence || "no licence"}`),
    ];
    if (problems.length > 0) throw new Error(problems.join("; "));
    const noteText = notes.map((p) => `${p.name} ${p.licence}`).join(", ");
    return {
      result: "pass",
      detail:
        `${npm.found.length} npm, ${crates.length} crates, bun. ` +
        `Weak copyleft: ${noteText || "none"}. ` +
        `${excepted.length} with their own terms are in the next row. List: ${file}`,
    };
  });

  // Not a pass: nobody has agreed to these terms for a public release yet.
  await step("licences with their own terms", () => {
    const { excepted } = sortLicences(licensed ?? []);
    if (excepted.length === 0) return { result: "info", detail: "none" };
    const list = excepted.map(
      (p) => `${p.name} ${p.version}: ${LICENCE_EXCEPTIONS[`${p.name}@${p.version}`]}`,
    );
    return {
      result: "info",
      detail: `Not open-source licences. The owner must decide before a public release. ${list.join(" ")}`,
    };
  }, ["third-party licences"]);

  await step("licence notices", () => ({
    result: "info",
    detail:
      "Licence notices do not ship inside the app yet. JavaScriptCore inside Bun is LGPL-2.1 " +
      "and statically linked into kivobotd: it needs a proper notice before a public release.",
  }));

  await step("size budget", () => {
    const app = mb(folderBytes(copied));
    const dmg = mb(statSync(dmgPath).size);
    const over: string[] = [];
    if (app > BUDGET_MB.app) over.push(`app ${app.toFixed(1)} MB > ${BUDGET_MB.app} MB`);
    if (dmg > BUDGET_MB.dmg) over.push(`DMG ${dmg.toFixed(1)} MB > ${BUDGET_MB.dmg} MB`);
    const detail = `app ${app.toFixed(1)} MB (budget ${BUDGET_MB.app}), DMG ${dmg.toFixed(1)} MB (budget ${BUDGET_MB.dmg})`;
    if (over.length > 0) throw new Error(`${over.join("; ")}. ${detail}`);
    return { result: "pass", detail };
  }, ["DMG contents"]);
} finally {
  // Neither of these may stop the table from being written.
  try {
    if (isMounted(mountPoint)) detach(mountPoint);
  } catch (error) {
    console.error(`Could not detach ${mountPoint}: ${(error as Error).message}`);
  }
  try {
    // Not while the DMG is still mounted there: that would walk into the volume.
    if (!isMounted(mountPoint)) rmSync(temp, { recursive: true, force: true });
  } catch (error) {
    console.error(`Could not remove ${temp}: ${(error as Error).message}`);
  }
}

// --- the table ----------------------------------------------------------------------------------

const failed = rows.filter((r) => r.result === "FAIL");
const skipped = rows.filter((r) => r.result === "skip");
const verdict =
  failed.length > 0 ? `FAIL (${failed.length})` : skipped.length > 0 ? "INCOMPLETE" : "pass";
const table = [
  "| Check | Result | Time | Detail |",
  "|---|---|---|---|",
  ...rows.map(
    (r) =>
      `| ${r.name} | ${r.result} | ${r.seconds.toFixed(0)} s | ${r.detail.replaceAll("|", "\\|")} |`,
  ),
].join("\n");
const report = [
  `# release:check, KivoBot ${versionNow}`,
  "",
  `Run ${new Date().toISOString()}. Result: ${verdict}.`,
  "",
  table,
  "",
].join("\n");
writeFileSync(join(outDir, "release-check.md"), report);
console.log(`\n${table}\n`);
console.log(`release:check: ${verdict}. Report: ${join(outDir, "release-check.md")}`);
if (!existsSync(dmgPath)) console.log("No DMG was made.");
process.exit(verdict === "pass" ? 0 : 1);

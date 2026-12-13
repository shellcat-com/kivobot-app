// `bun run update:test`: auto-update and start at login, end to end, on this Mac (T57).
//
// It never uses the real update key. It makes two throwaway key pairs, each with its own
// password, in a new temp folder, and deletes that folder at the end.
//
// It builds two self-contained test apps with `bun run app:build` (which takes the heavy lock
// itself): an older and a newer version, both with a test identifier (so no real settings or
// login item are touched), a local update address, http://127.0.0.1:47670/latest.json, and
// the first throwaway public key. They are built in their own Cargo folder
// (src-tauri/target/update-test), so the normal app is not replaced. It signs the newer one
// with the throwaway key and serves the feed on 127.0.0.1 only, from this process. Then, with
// a scratch data folder and port 47671:
//   F. `update:feed` refuses the test build, and the key signs nothing without its password;
//   A. the older app sees the newer one, downloads it, checks its signature, installs it in
//      place, relaunches, and the relaunched app is the newer version and finds no update;
//   B. a bundle changed after signing is refused; C. a feed that names another version than
//      the signed one is refused; D. a bundle signed with another key is refused;
//   L. start at login on writes the test LaunchAgent, the agent's command opens the app hidden
//      with its daemon running, a LaunchAgent that names another path is removed by a copy in
//      a temp folder and written again by the app in its lasting place, off removes it, and
//      launchd knows no job by that label.
// It stops the feed, every app it started and their daemons, removes the test LaunchAgent if
// one is left, checks that the normal app and ~/.kivobot-release/ are as they were, and
// writes the evidence to .artifacts/t57/update-e2e.log.

import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir, tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { APP_PATH, appPathIn } from "./app-build";
import { generateKey, keyPaths, newPassword } from "./release-key";
import { desktopDir, repoRoot } from "./tauri";
import {
  appConfig,
  appVersion,
  bundleName,
  feedFor,
  makeFeed,
  packApp,
  signFile,
} from "./update-feed";

const OLD = "0.57.0";
const NEW = "0.57.1";
const TEST_ID = "app.kivobot.desktop.t57test";
const FEED_PORT = 47670;
const APP_PORT = 47671;
const LOGIN_ARG = "--kivobot-login";

const root = join(repoRoot, ".kivobot-dev", "t57");
const artifacts = join(repoRoot, ".artifacts", "t57");
const updateLog = join(root, "update.log");
const runApp = join(root, "run", "KivoBot.app");
const exe = join(runApp, "Contents", "MacOS", "kivobot");
const plist = join(homedir(), "Library", "LaunchAgents", `${TEST_ID}.plist`);
const uid = userInfo().uid;
/** The test builds' own Cargo folder. The normal app's folder is never written. */
const TEST_TARGET = join(desktopDir, "src-tauri", "target", "update-test");
mkdirSync(root, { recursive: true });
mkdirSync(artifacts, { recursive: true });
/** The throwaway keys, the feed, and a copy of the app in a temporary place. Deleted at the end. */
const temp = realpathSync(mkdtempSync(join(tmpdir(), "kivobot-t57-")));
chmodSync(temp, 0o700);
const tempApp = join(temp, "copy", "KivoBot.app");

/** What must be the same after the test: the normal app and the real key folder. */
const untouched = [
  join(APP_PATH, "Contents", "MacOS", "kivobot"),
  join(APP_PATH, "Contents", "Info.plist"),
  keyPaths().dir,
  keyPaths().privateKey,
  keyPaths().publicKey,
];
function fingerprint(path: string): string {
  const info = statSync(path, { throwIfNoEntry: false });
  return info ? `${info.mtimeMs}:${info.size}:${(info.mode & 0o777).toString(8)}` : "absent";
}
const fingerprintsBefore = untouched.map(fingerprint);

const evidence: string[] = [];
function note(line: string): void {
  console.log(line);
  evidence.push(line);
}
const rows: Array<{ check: string; ok: boolean; detail: string }> = [];
function record(check: string, ok: boolean, detail = ""): void {
  rows.push({ check, ok, detail });
  note(`${ok ? "ok  " : "FAIL"} ${check}${detail ? `: ${detail}` : ""}`);
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
async function waitGone(pid: number, ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (!alive(pid)) return true;
    await Bun.sleep(100);
  }
  return !alive(pid);
}
/** Processes whose command names the scratch or temp folder: only what this test started. */
function ours(): Array<{ pid: number; command: string }> {
  const out = Bun.spawnSync(["/bin/ps", "-axo", "pid=,command="]).stdout.toString();
  return out
    .split("\n")
    .map((line) => line.trim().match(/^(\d+)\s+(.*)$/))
    .filter((m): m is RegExpMatchArray => m !== null)
    .map((m) => ({ pid: Number(m[1]), command: m[2] ?? "" }))
    .filter((p) => [root, temp].some((dir) => p.command.includes(dir)) && p.pid !== process.pid);
}
async function stopOurs(): Promise<void> {
  // The apps first (each stops its own daemon), then anything left, by pid.
  const apps = ours().filter((p) => /\/MacOS\/kivobot(\s|$)/.test(p.command));
  for (const p of [...apps, ...ours().filter((p) => !apps.includes(p))]) {
    if (!alive(p.pid)) continue;
    process.kill(p.pid, "SIGTERM");
    await waitGone(p.pid, 20_000);
  }
}

function logText(): string {
  return existsSync(updateLog) ? readFileSync(updateLog, "utf8") : "";
}
async function waitLog(re: RegExp, ms: number): Promise<RegExpMatchArray | null> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    const m = logText().match(re);
    if (m) return m;
    await Bun.sleep(200);
  }
  return logText().match(re);
}
async function portAnswers(ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      await fetch(`http://127.0.0.1:${APP_PORT}/`, { signal: AbortSignal.timeout(1_000) });
      return true;
    } catch {
      await Bun.sleep(300);
    }
  }
  return false;
}
/** Waits until nothing this test started is running. */
async function noneOfOurs(ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (ours().length === 0) return true;
    await Bun.sleep(300);
  }
  return ours().length === 0;
}
async function portClosed(ms: number): Promise<boolean> {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    try {
      await fetch(`http://127.0.0.1:${APP_PORT}/`, { signal: AbortSignal.timeout(500) });
      await Bun.sleep(300);
    } catch {
      return true;
    }
  }
  return false;
}

/** The windows of a process that are on screen now, through CoreGraphics in JXA. */
function onScreenWindows(pid: number): number {
  const script = `ObjC.import('CoreGraphics');
const list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionOnScreenOnly, 0)));
String((list || []).filter((w) => w.kCGWindowOwnerPID == ${pid} && w.kCGWindowLayer == 0).length);`;
  const out = Bun.spawnSync(["/usr/bin/osascript", "-l", "JavaScript", "-e", script]);
  return Number(out.stdout.toString().trim() || "-1");
}

function appEnv(extra: Record<string, string>): Record<string, string> {
  return {
    HOME: process.env.HOME ?? "",
    USER: process.env.USER ?? "",
    LANG: process.env.LANG ?? "en_US.UTF-8",
    TMPDIR: process.env.TMPDIR ?? "/tmp",
    SHELL: process.env.SHELL ?? "/bin/zsh",
    PATH: "/usr/bin:/bin:/usr/sbin:/sbin",
    KIVOBOT_DATA_DIR: join(root, "data"),
    KIVOBOT_WORKSPACE_DIR: join(root, "workspaces"),
    KIVOBOT_PORT: String(APP_PORT),
    KIVOBOT_OPEN: "0",
    KIVOBOT_DESKTOP_OPEN_DRY_RUN: "1",
    KIVOBOT_UPDATE_LOG: updateLog,
    ...extra,
  };
}

function startApp(command: string[], extra: Record<string, string>) {
  return Bun.spawn(command, {
    cwd: root,
    env: appEnv(extra),
    stdout: Bun.file(join(root, "app-stdout.log")),
    stderr: Bun.file(join(root, "app-stderr.log")),
  });
}

function installOld(): void {
  rmSync(runApp, { recursive: true, force: true });
  mkdirSync(join(root, "run"), { recursive: true });
  Bun.spawnSync(["/usr/bin/ditto", join(root, "builds", OLD, "KivoBot.app"), runApp]);
}

// --- 0. checks before -------------------------------------------------------------------

const load = Number(
  Bun.spawnSync(["/usr/sbin/sysctl", "-n", "vm.loadavg"]).stdout.toString().split(" ")[1],
);
note(`T57 update and login test, ${new Date().toISOString()}, load ${load}`);
if (load > 50) {
  rmSync(temp, { recursive: true, force: true });
  console.error("Load is above 50. Stopping.");
  process.exit(1);
}
if (existsSync(plist)) {
  rmSync(temp, { recursive: true, force: true });
  console.error(`${plist} exists before the test. Remove it by hand first; the test will not.`);
  process.exit(1);
}
if (ours().length > 0) {
  rmSync(temp, { recursive: true, force: true });
  console.error("Processes from an earlier run still hold the scratch folder:");
  for (const p of ours()) console.error(`  ${p.pid} ${p.command.slice(0, 120)}`);
  process.exit(1);
}

// --- 1. the throwaway keys ------------------------------------------------------------------

const testKey = join(temp, "test.key");
const testPassword = newPassword();
const otherKey = join(temp, "other.key");
const otherPassword = newPassword();
if (!generateKey(testKey, testPassword) || !generateKey(otherKey, otherPassword)) {
  rmSync(temp, { recursive: true, force: true });
  console.error("Making the throwaway keys failed.");
  process.exit(1);
}
const testPublic = readFileSync(`${testKey}.pub`, "utf8").trim();
note(`throwaway keys in ${temp} (mode 700), each with a random password`);

// --- 2. the two test builds ---------------------------------------------------------------

for (const version of [OLD, NEW]) {
  const config = join(root, `test-${version}.json`);
  writeFileSync(
    config,
    JSON.stringify({
      version,
      identifier: TEST_ID,
      plugins: {
        updater: {
          pubkey: testPublic,
          endpoints: [`http://127.0.0.1:${FEED_PORT}/latest.json`],
          dangerousInsecureTransportProtocol: true,
        },
      },
    }),
  );
  const started = performance.now();
  const build = Bun.spawn(
    ["bun", "run", "app:build", "--config", config, "--target-dir", TEST_TARGET],
    { cwd: repoRoot, stdout: "inherit", stderr: "inherit" },
  );
  if ((await build.exited) !== 0) {
    rmSync(temp, { recursive: true, force: true });
    console.error(`The ${version} test build failed.`);
    process.exit(1);
  }
  const target = join(root, "builds", version, "KivoBot.app");
  rmSync(target, { recursive: true, force: true });
  mkdirSync(join(root, "builds", version), { recursive: true });
  Bun.spawnSync(["/usr/bin/ditto", appPathIn(TEST_TARGET), target]);
  note(`built ${version} in ${((performance.now() - started) / 1000).toFixed(0)} s`);
}
for (const version of [OLD, NEW]) {
  const app = join(root, "builds", version, "KivoBot.app");
  const says = existsSync(app) ? appConfig(app) : null;
  record(
    `test build ${version} has the test identifier and the throwaway public key`,
    says !== null &&
      appVersion(app) === version &&
      says.identifier === TEST_ID &&
      says.updater?.pubkey === testPublic,
    app,
  );
}

// --- 3. the feed --------------------------------------------------------------------------

const baseUrl = `http://127.0.0.1:${FEED_PORT}/`;
const newApp = join(root, "builds", NEW, "KivoBot.app");
{
  note("\n== F. update:feed refuses a test build; the key needs its password");
  // The same call `bun run update:feed` makes, with the throwaway key. It must stop before
  // it packs or signs anything.
  const refusedOut = join(temp, "refused");
  let refusal = "";
  try {
    makeFeed({
      app: newApp,
      outDir: refusedOut,
      baseUrl,
      privateKey: testKey,
      password: testPassword,
    });
  } catch (error) {
    refusal = error instanceof Error ? error.message : String(error);
  }
  record(
    "update:feed refuses the test build: identifier, http address, insecure switch",
    refusal.includes(`its identifier is ${TEST_ID}`) &&
      refusal.includes("its update address is not https") &&
      refusal.includes("dangerousInsecureTransportProtocol") &&
      !existsSync(refusedOut),
    refusal || "it made a feed",
  );
}
const feedDir = join(temp, "feed");
mkdirSync(feedDir, { recursive: true });
const bundleFile = join(feedDir, bundleName(NEW));
packApp(newApp, bundleFile);
{
  let withoutPassword = "signed";
  try {
    signFile(bundleFile, NEW, testKey, "");
  } catch (error) {
    withoutPassword = error instanceof Error ? error.message : String(error);
  }
  rmSync(`${bundleFile}.sig`, { force: true });
  record(
    "the throwaway key signs nothing without its password",
    withoutPassword !== "signed",
    withoutPassword,
  );
}
const feed = feedFor({
  version: NEW,
  signature: signFile(bundleFile, NEW, testKey, testPassword),
  baseUrl,
  notes: "T57 test update",
});
const goodBundle = new Uint8Array(readFileSync(bundleFile));
const goodFeed = JSON.stringify(feed);
record(
  "feed signed with the throwaway key",
  feed.version === NEW,
  `${bundleName(NEW)}, ${(goodBundle.length / 1024 / 1024).toFixed(1)} MB`,
);

let served = { feed: goodFeed, bundle: goodBundle };
const hits: string[] = [];
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: FEED_PORT,
  fetch(request) {
    const path = new URL(request.url).pathname;
    hits.push(`${request.method} ${path}`);
    if (path === "/latest.json") {
      return new Response(served.feed, { headers: { "content-type": "application/json" } });
    }
    if (path === `/${bundleName(NEW)}`) {
      return new Response(served.bundle, {
        headers: { "content-type": "application/octet-stream" },
      });
    }
    return new Response("not found", { status: 404 });
  },
});
note(`feed on http://127.0.0.1:${server.port}/ (127.0.0.1 only)`);

let failedEarly = false;
try {
  // --- A. a good update ---------------------------------------------------------------------
  {
    note("\n== A. older build finds, installs and relaunches into the newer one");
    installOld();
    writeFileSync(updateLog, "");
    hits.length = 0;
    const app = startApp([exe], { KIVOBOT_UPDATE_SELFTEST: "1" });
    const first = app.pid;
    const found = await waitLog(
      new RegExp(
        `found version ${NEW.replace(/\./g, "\\.")} \\(this is ${OLD.replace(/\./g, "\\.")}\\)`,
      ),
      60_000,
    );
    record("older build sees the newer one", found !== null, found?.[0] ?? "no line");
    const checked = await waitLog(/downloaded (\d+) bytes; signature checked/, 60_000);
    record("downloaded and the signature verified", checked !== null, checked?.[0] ?? "no line");
    const installed = await waitLog(new RegExp(`installed ${NEW.replace(/\./g, "\\.")}`), 60_000);
    record("installed in place", installed !== null);
    const opened = await waitLog(/opened the new version/, 60_000);
    record("relaunched through open -n", opened !== null);
    const oldGone = await waitGone(first, 30_000);
    record("the older app quit", oldGone, `pid ${first}`);
    const relaunched = await waitLog(
      new RegExp(`(\\d+) pid (\\d+): version ${NEW.replace(/\./g, "\\.")};`),
      60_000,
    );
    const second = Number(relaunched?.[2] ?? 0);
    record(
      "the relaunched app is the newer version",
      relaunched !== null && second !== first && alive(second),
      `pid ${second}`,
    );
    const done = await waitLog(new RegExp(`pid ${second}: self-test done: (\\w+)`), 60_000);
    record("the newer version finds no update", done?.[1] === "upToDate", done?.[0] ?? "no line");
    const onDisk = appVersion(runApp);
    record("the app on disk is the newer version", onDisk === NEW, `Info.plist ${onDisk}`);
    const sig = Bun.spawnSync(["/usr/bin/codesign", "--verify", "--deep", "--strict", runApp]);
    record("the installed app's signature verifies", sig.exitCode === 0);
    record("the relaunched app's daemon answers", await portAnswers(60_000), `port ${APP_PORT}`);
    const feedHits = hits.filter((h) => h === "GET /latest.json").length;
    const bundleHits = hits.filter((h) => h === `GET /${bundleName(NEW)}`).length;
    record(
      "the feed saw both checks and one download",
      feedHits >= 2 && bundleHits === 1,
      hits.join(", "),
    );
    if (second > 0 && alive(second)) process.kill(second, "SIGTERM");
    const secondGone = second > 0 ? await waitGone(second, 30_000) : false;
    const closed = await portClosed(20_000);
    record(
      "the newer app and its daemon stopped",
      secondGone && closed && (await noneOfOurs(30_000)),
    );
    for (const line of logText().trim().split("\n")) note(`  log: ${line}`);
  }

  // --- B, C, D: refused updates ---------------------------------------------------------
  const refused = async (name: string, feed: string, bundle: Uint8Array<ArrayBuffer>) => {
    note(`\n== ${name}`);
    installOld();
    writeFileSync(updateLog, "");
    served = { feed, bundle };
    const app = startApp([exe], { KIVOBOT_UPDATE_SELFTEST: "1" });
    const done = await waitLog(/self-test done: (.*)/, 90_000);
    const words = done?.[1] ?? "";
    record(`${name}: refused`, words.includes("signature did not match"), words || "no line");
    const refusedLine = logText().match(/refused: (.*)/)?.[1] ?? "";
    note(`  the updater said: ${refusedLine}`);
    record(`${name}: the app on disk is unchanged`, appVersion(runApp) === OLD);
    record(`${name}: no relaunch`, alive(app.pid) && !logText().includes("opened the new version"));
    const page = await waitLog(/page ready; window (\w+)/, 60_000);
    const windows = page?.[1] ?? "no page";
    note(`  a normal start: window ${windows}; on screen ${onScreenWindows(app.pid)}`);
    app.kill("SIGTERM");
    const gone = await waitGone(app.pid, 30_000);
    record(
      `${name}: app and daemon stopped`,
      gone && (await portClosed(20_000)) && (await noneOfOurs(30_000)),
    );
    return windows;
  };

  const tampered = goodBundle.slice();
  const middle = Math.floor(tampered.length / 2);
  tampered[middle] = (tampered[middle] ?? 0) ^ 0xff;
  const normalWindows = await refused("B. a bundle changed after signing", goodFeed, tampered);

  const otherVersion = JSON.stringify({ ...feed, version: "0.57.2" });
  await refused(
    "C. a feed that names another version than the signed one",
    otherVersion,
    goodBundle,
  );

  {
    mkdirSync(join(temp, "other"), { recursive: true });
    const copy = join(temp, "other", bundleName(NEW));
    cpSync(bundleFile, copy);
    const otherFeed = feedFor({
      version: NEW,
      signature: signFile(copy, NEW, otherKey, otherPassword),
      baseUrl,
    });
    await refused("D. a bundle signed with another key", JSON.stringify(otherFeed), goodBundle);
  }
  record(
    "a normal start shows its window (control for L)",
    normalWindows === "shown",
    `window ${normalWindows}`,
  );

  // --- L. start at login --------------------------------------------------------------------
  {
    note("\n== L. start at login, with the test label only");
    const launchd = () => Bun.spawnSync(["/bin/launchctl", "print", `gui/${uid}/${TEST_ID}`]);
    record(
      "before: no test LaunchAgent, launchd knows no such job",
      !existsSync(plist) && launchd().exitCode !== 0,
    );
    installOld();
    writeFileSync(updateLog, "");
    served = { feed: goodFeed, bundle: goodBundle };

    const on = startApp([exe], { KIVOBOT_LOGIN_SELFTEST: "on" });
    const onLine = await waitLog(/login self-test on: (.*)/, 30_000);
    record(
      "the switch on writes the LaunchAgent",
      (onLine?.[1] ?? "").includes("enabled true") && existsSync(plist),
      onLine?.[0] ?? "no line",
    );
    on.kill("SIGTERM");
    await waitGone(on.pid, 30_000);
    await portClosed(20_000);

    const lint = Bun.spawnSync(["/usr/bin/plutil", "-lint", plist]);
    const label = Bun.spawnSync(["/usr/bin/plutil", "-extract", "Label", "raw", plist])
      .stdout.toString()
      .trim();
    const args = JSON.parse(
      Bun.spawnSync([
        "/usr/bin/plutil",
        "-extract",
        "ProgramArguments",
        "json",
        "-o",
        "-",
        plist,
      ]).stdout.toString() || "[]",
    ) as string[];
    const atLoad = Bun.spawnSync(["/usr/bin/plutil", "-extract", "RunAtLoad", "raw", plist])
      .stdout.toString()
      .trim();
    record("the LaunchAgent is valid", lint.exitCode === 0, lint.stdout.toString().trim());
    record("its label is the test label", label === TEST_ID, label);
    record(
      "it runs this app with the login flag",
      args.length === 2 &&
        args[0]?.endsWith("/run/KivoBot.app/Contents/MacOS/kivobot") === true &&
        args[1] === LOGIN_ARG,
      JSON.stringify(args),
    );
    record("it runs at login", atLoad === "true");
    note(`  plist: ${readFileSync(plist, "utf8").replace(/\s+/g, " ")}`);

    // What launchd would run at login, with the scratch data folder.
    writeFileSync(updateLog, "");
    const login = startApp(args, {});
    const hidden = await waitLog(/opened at login, window hidden/, 30_000);
    const up = await portAnswers(60_000);
    const page = await waitLog(/page ready; window (\w+)/, 60_000);
    await Bun.sleep(1_500);
    const windows = onScreenWindows(login.pid);
    record(
      "opened at login: daemon running, page loaded, window hidden",
      hidden !== null && up && page?.[1] === "hidden",
      `window ${page?.[1] ?? "no page"}; ${windows} on screen`,
    );
    login.kill("SIGTERM");
    await waitGone(login.pid, 30_000);
    await portClosed(20_000);

    // A LaunchAgent that names another path than the app that runs.
    const goodPlist = readFileSync(plist, "utf8");
    const program = () =>
      Bun.spawnSync(["/usr/bin/plutil", "-extract", "ProgramArguments.0", "raw", plist])
        .stdout.toString()
        .trim();
    /** Starts an app that only reports start at login, and returns what it logged. */
    const reportLogin = async (command: string[]): Promise<string> => {
      writeFileSync(updateLog, "");
      const app = startApp(command, { KIVOBOT_LOGIN_SELFTEST: "status" });
      await waitLog(/login self-test status: /, 30_000);
      const text = logText();
      app.kill("SIGTERM");
      await waitGone(app.pid, 30_000);
      await portClosed(20_000);
      return text;
    };
    const gone = join(root, "moved-away", "KivoBot.app", "Contents", "MacOS", "kivobot");
    const stale = goodPlist.replace(args[0] ?? "", gone);
    mkdirSync(join(temp, "copy"), { recursive: true });
    Bun.spawnSync(["/usr/bin/ditto", join(root, "builds", OLD, "KivoBot.app"), tempApp]);
    const tempExe = join(tempApp, "Contents", "MacOS", "kivobot");

    const kept = await reportLogin([tempExe]);
    record(
      "a copy in a temp folder leaves the installed app's LaunchAgent alone, and is not on",
      !kept.includes("pointed at another path") &&
        kept.includes("enabled false; available false") &&
        existsSync(plist) &&
        readFileSync(plist, "utf8") === goodPlist,
      kept.match(/login self-test status: .*/)?.[0] ?? "no line",
    );

    writeFileSync(plist, stale);
    const removed = await reportLogin([tempExe]);
    record(
      "a copy in a temp folder removes a LaunchAgent whose program is gone",
      removed.includes("pointed at another path; removed") &&
        removed.includes("enabled false") &&
        !existsSync(plist),
      removed.match(/start at login pointed.*/)?.[0] ?? "no line",
    );

    writeFileSync(plist, stale);
    const rewritten = await reportLogin([exe]);
    record(
      "the app in its lasting place writes a LaunchAgent for another path again",
      rewritten.includes("pointed at another path; rewritten for this app") &&
        rewritten.includes("enabled true") &&
        program() === args[0] &&
        program() !== gone,
      `${rewritten.match(/start at login pointed.*/)?.[0] ?? "no line"}; now ${program()}`,
    );

    writeFileSync(updateLog, "");
    const off = startApp([exe], { KIVOBOT_LOGIN_SELFTEST: "off" });
    const offLine = await waitLog(/login self-test off: (.*)/, 30_000);
    record(
      "the switch off removes the LaunchAgent",
      (offLine?.[1] ?? "").includes("enabled false") && !existsSync(plist),
      offLine?.[0] ?? "no line",
    );
    off.kill("SIGTERM");
    await waitGone(off.pid, 30_000);
    await portClosed(20_000);
    const after = launchd();
    record(
      "after: launchd knows no job by the test label",
      after.exitCode !== 0,
      after.stderr.toString().trim().split("\n")[0] ?? "",
    );
  }
} catch (error) {
  failedEarly = true;
  record("the test ran to the end", false, error instanceof Error ? error.message : String(error));
} finally {
  server.stop(true);
  note("feed stopped");
  await stopOurs();
  if (existsSync(plist)) {
    rmSync(plist, { force: true });
    note(`removed a left-over ${plist}`);
  }
  record("nothing left running from the test", ours().length === 0);
  record("no test LaunchAgent left", !existsSync(plist));
  rmSync(temp, { recursive: true, force: true });
  record("the throwaway keys and the feed are deleted", !existsSync(temp));
  const now = untouched.map(fingerprint);
  record(
    "the normal app and ~/.kivobot-release/ are as they were",
    now.every((print, i) => print === fingerprintsBefore[i]),
    untouched.filter((_, i) => now[i] !== fingerprintsBefore[i]).join(", "),
  );
}

const failed = rows.filter((r) => !r.ok);
note(
  `\nupdate:test: ${failed.length === 0 && !failedEarly ? "ok" : `FAILED (${failed.length})`}, ${rows.length - failed.length}/${rows.length} checks`,
);
writeFileSync(join(artifacts, "update-e2e.log"), `${evidence.join("\n")}\n`);
console.log(`Evidence: ${join(artifacts, "update-e2e.log")}`);
process.exit(failed.length === 0 ? 0 : 1);

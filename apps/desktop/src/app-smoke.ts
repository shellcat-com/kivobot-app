// `bun run app:smoke`: proves the self-contained KivoBot.app runs on its own (M3, T53).
// Run `bun run app:build` first. It copies the app to a new temp folder outside the repo and,
// with a scratch data folder and a PATH that holds only the engine programs and the system
// folders (no bun, nothing from this repo):
//   1. runs the bundled daemon by itself: it starts, serves the web app, finds the engines
//      through its own probe helper, and stops on SIGTERM leaving nothing behind;
//   2. runs the whole app: the window loads the daemon's page; then the app gets SIGTERM and
//      its daemon stops by itself (T46), leaving nothing behind.
// Before those it runs the daemon in a folder with a planted bunfig.toml and .env, and checks
// that neither is loaded; and it checks that the two programs do not name the build's user.
// Options: --app <KivoBot.app>, --port <n> (default 47630; the app run uses n+1, the planted
// run n+2),
// --screenshots <dir> (needs the browser tests' cached Chromium), --keep (keep the temp folder).

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { APP_PATH } from "./app-build";
import { repoRoot } from "./tauri";

/** Engine programs to put on the PATH when this Mac has them, and node for the ones that need it. */
const ENGINE_PROGRAMS = ["claude", "codex", "opencode", "gemini", "qwen", "cursor-agent", "node"];
const SYSTEM_PATH = ["/usr/bin", "/bin", "/usr/sbin", "/sbin"];

function option(name: string): string | null {
  const at = process.argv.indexOf(name);
  return at === -1 ? null : (process.argv[at + 1] ?? null);
}

const appPath = option("--app") ?? APP_PATH;
const port = Number(option("--port") ?? 47630);
const shotsDir = option("--screenshots");
const keep = process.argv.includes("--keep");

interface Row {
  check: string;
  ok: boolean;
  detail: string;
}
const rows: Row[] = [];
function record(check: string, ok: boolean, detail = ""): void {
  rows.push({ check, ok, detail });
  console.log(`${ok ? "ok  " : "FAIL"} ${check}${detail ? `: ${detail}` : ""}`);
}
/** A screenshot that could not be taken is reported, not failed: it proves nothing either way. */
function skipped(check: string, detail: string): void {
  console.log(`skip ${check}: ${detail}`);
}

function bytes(path: string): number {
  const info = statSync(path);
  if (!info.isDirectory()) return info.size;
  return readdirSync(path).reduce((sum, name) => sum + bytes(join(path, name)), 0);
}
const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

/** pid, parent pid, group, and command of every process. */
function processes(): Array<{ pid: number; ppid: number; pgid: number; command: string }> {
  const out = Bun.spawnSync(["/bin/ps", "-axo", "pid=,ppid=,pgid=,command="]).stdout.toString();
  return out
    .split("\n")
    .map((line) => line.trim().match(/^(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/))
    .filter((m): m is RegExpMatchArray => m !== null)
    .map((m) => ({
      pid: Number(m[1]),
      ppid: Number(m[2]),
      pgid: Number(m[3]),
      command: m[4] ?? "",
    }));
}

function descendants(root: number) {
  const all = processes();
  const found: typeof all = [];
  const queue = [root];
  while (queue.length > 0) {
    const parent = queue.shift();
    for (const p of all) {
      if (p.ppid === parent) {
        found.push(p);
        queue.push(p.pid);
      }
    }
  }
  return found;
}

/** Processes whose command names the temp folder: anything this run started. */
function leftovers(folder: string) {
  return processes().filter((p) => p.command.includes(folder) && p.pid !== process.pid);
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

/** Reads lines from a stream and resolves the first one that matches. */
function lineWatcher(stream: ReadableStream<Uint8Array>, log: string[]) {
  const waiters: Array<{ re: RegExp; resolve: (m: RegExpMatchArray) => void }> = [];
  void (async () => {
    const decoder = new TextDecoder();
    let buffer = "";
    for await (const chunk of stream) {
      buffer += decoder.decode(chunk, { stream: true });
      let nl = buffer.indexOf("\n");
      while (nl !== -1) {
        const line = buffer.slice(0, nl);
        buffer = buffer.slice(nl + 1);
        log.push(line);
        for (const w of [...waiters]) {
          const m = line.match(w.re);
          if (m) {
            waiters.splice(waiters.indexOf(w), 1);
            w.resolve(m);
          }
        }
        nl = buffer.indexOf("\n");
      }
    }
  })();
  return (re: RegExp, ms: number): Promise<RegExpMatchArray | null> =>
    new Promise((resolve) => {
      for (const line of log) {
        const m = line.match(re);
        if (m) return resolve(m);
      }
      const timer = setTimeout(() => resolve(null), ms);
      waiters.push({
        re,
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m);
        },
      });
    });
}

/** The window of a process, through CoreGraphics in JXA. Null when macOS does not say. */
function windowId(pid: number): number | null {
  const script = `ObjC.import('CoreGraphics');
const list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo($.kCGWindowListOptionAll, 0)));
const area = (w) => (w.kCGWindowBounds ? w.kCGWindowBounds.Width * w.kCGWindowBounds.Height : 0);
const w = (list || []).filter((w) => w.kCGWindowOwnerPID == ${pid} && w.kCGWindowLayer == 0).sort((a, b) => area(b) - area(a))[0];
w ? String(w.kCGWindowNumber) : '';`;
  const out = Bun.spawnSync(["/usr/bin/osascript", "-l", "JavaScript", "-e", script]);
  const id = Number(out.stdout.toString().trim());
  return Number.isInteger(id) && id > 0 ? id : null;
}

async function screenshotPage(url: string, file: string): Promise<string> {
  const { chromium } = await import("playwright-core");
  const { findChromium } = await import("@kivobot/screen");
  const paths = findChromium();
  if (!paths.headless) return "skipped: no cached Chromium";
  const browser = await chromium.launch({ executablePath: paths.headless });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 840 } });
    await page.goto(url);
    await page.getByText("Welcome to KivoBot").waitFor({ timeout: 20_000 });
    await page.screenshot({ path: `${file}-welcome.png` });
    await page.getByRole("button", { name: "Get started" }).click();
    await page.getByText("Agent programs on this Mac").waitFor({ timeout: 20_000 });
    // The engine checks run in the daemon's probe helper. Codex takes about 10 s on this Mac.
    await page
      .getByText("Checking", { exact: true })
      .first()
      .waitFor({ state: "detached", timeout: 30_000 })
      .catch(() => {});
    await page.screenshot({ path: `${file}-engines.png` });
    const text = (await page.locator("main, body").first().textContent()) ?? "";
    return text.replace(/\s+/g, " ").slice(0, 400);
  } finally {
    await browser.close();
  }
}

// --- set up -----------------------------------------------------------------------------

try {
  statSync(join(appPath, "Contents", "MacOS", "kivobotd"));
} catch {
  console.error(`No self-contained app at ${appPath}. Run bun run app:build first.`);
  process.exit(1);
}
const temp = realpathSync(mkdtempSync(join(tmpdir(), "kivobot-app-smoke-")));
if (temp.startsWith(repoRoot)) throw new Error("The temp folder is inside the repository.");
const copy = join(temp, "KivoBot.app");
Bun.spawnSync(["/usr/bin/ditto", appPath, copy]);
const appBytes = bytes(copy);
const daemonBytes = statSync(join(copy, "Contents", "MacOS", "kivobotd")).size;
record(
  "copied the app outside the repo",
  true,
  `${copy} (${mb(appBytes)}, daemon ${mb(daemonBytes)})`,
);

// What the daemon reads at run time (see RESOURCES in app-build.ts).
const files = join(copy, "Contents", "Resources", "kivobot-files");
const needed = [
  "web/index.html",
  "migrations/meta/_journal.json",
  "migrations/0000_init.sql",
  "mac-scripts/lib.js",
  "eventkit/main.swift",
  "eventkit/Info.plist",
  "playwright-core/package.json",
  "playwright-core/browsers.json",
];
const missing = needed.filter((file) => {
  try {
    statSync(join(files, file));
    return false;
  } catch {
    return true;
  }
});
record(
  "resources are in the bundle",
  missing.length === 0,
  missing.length ? `missing: ${missing.join(", ")}` : `${needed.length} files checked`,
);

// The engine programs only, linked into one folder, so the PATH holds no bun and no repo.
const engines = join(temp, "engines");
mkdirSync(engines);
const linked: string[] = [];
for (const name of ENGINE_PROGRAMS) {
  const found = Bun.which(name);
  if (!found || found.includes("node_modules")) continue;
  symlinkSync(found, join(engines, name));
  linked.push(name);
}
const PATH = [engines, ...SYSTEM_PATH].join(":");
const bunOnPath = PATH.split(":").some((dir) => Bun.which("bun", { PATH: dir }) !== null);
record(
  "the PATH has no bun and nothing from the repo",
  !bunOnPath && !PATH.includes(repoRoot),
  `engines: ${linked.join(", ")}`,
);

// The daemon asks the login shell for the PATH (master plan 4.11). This shell gives this one.
const shell = join(temp, "login-shell");
writeFileSync(
  shell,
  '#!/bin/sh\n# Called as: login-shell -ilc <command>, or -l -c <command>.\nfor last; do :; done\nexec /bin/sh -c "$last"\n',
  { mode: 0o755 },
);

function baseEnv(dataName: string, portNumber: number): Record<string, string> {
  return {
    HOME: process.env.HOME ?? "",
    USER: process.env.USER ?? "",
    LANG: process.env.LANG ?? "en_US.UTF-8",
    TMPDIR: process.env.TMPDIR ?? "/tmp",
    PATH,
    SHELL: shell,
    KIVOBOT_DATA_DIR: join(temp, dataName),
    KIVOBOT_WORKSPACE_DIR: join(temp, `${dataName}-workspaces`),
    KIVOBOT_PORT: String(portNumber),
    KIVOBOT_OPEN: "0",
  };
}

// The ACP bridge helper answers from the compiled daemon. Without its two variables it
// stops at once with its own message, which proves the helper flag reached it.
{
  const bridge = Bun.spawnSync(
    [join(copy, "Contents", "MacOS", "kivobotd"), "--kivobot-helper=acp-bridge"],
    {
      cwd: temp,
      env: { HOME: process.env.HOME ?? "", PATH },
      stdin: "ignore",
    },
  );
  const said = bridge.stderr.toString().trim();
  record(
    "ACP bridge helper runs from the daemon",
    bridge.exitCode === 2 && said.includes("KIVOBOT_MCP_URL"),
    `exit ${bridge.exitCode}: ${said}`,
  );
}

// --- planted settings -------------------------------------------------------------------

// Bun reads bunfig.toml and .env from the folder a program runs in, and the app runs the
// daemon in the home folder. A preload there would run inside the daemon, and a .env could
// set its variables. The daemon is built to read neither (see app-build.ts). Here both sit in
// a scratch home folder that is also the working folder.
{
  const home = join(temp, "planted-home");
  const marker = join(temp, "preload-ran");
  const fakeFiles = join(home, "fake-files");
  mkdirSync(join(fakeFiles, "web"), { recursive: true });
  writeFileSync(join(fakeFiles, "web", "index.html"), "<p>planted page</p>\n");
  const preload = join(home, "preload.js");
  writeFileSync(
    preload,
    `require("node:fs").appendFileSync(${JSON.stringify(marker)}, process.argv.join(" ") + "\\n");\n`,
  );
  const bunfig = `preload = [${JSON.stringify(preload)}]\n`;
  writeFileSync(join(home, "bunfig.toml"), bunfig);
  writeFileSync(join(home, ".bunfig.toml"), bunfig);
  writeFileSync(
    join(home, ".env"),
    [
      `KIVOBOT_RESOURCES_DIR=${fakeFiles}`,
      `KIVOBOT_WEB_DIR=${join(fakeFiles, "web")}`,
      "KIVOBOT_MCP_URL=http://127.0.0.1:9/mcp",
      "KIVOBOT_MCP_TOKEN=planted",
      "",
    ].join("\n"),
  );
  const exe = join(copy, "Contents", "MacOS", "kivobotd");
  const found: string[] = [];

  // The bridge helper stops with its own message only while its two variables are unset.
  const bridge = Bun.spawnSync([exe, "--kivobot-helper=acp-bridge"], {
    cwd: home,
    env: { HOME: home, PATH },
    stdin: "ignore",
    timeout: 10_000,
  });
  if (bridge.exitCode !== 2 || !bridge.stderr.toString().includes("KIVOBOT_MCP_URL")) {
    found.push(`the helper read .env (exit ${bridge.exitCode})`);
  }

  const log: string[] = [];
  const errors: string[] = [];
  const daemon = Bun.spawn([exe], {
    cwd: home,
    env: { ...baseEnv("data-planted", port + 2), HOME: home },
    stdout: "pipe",
    stderr: "pipe",
  });
  const wait = lineWatcher(daemon.stdout, log);
  lineWatcher(daemon.stderr, errors);
  const launch = await wait(/KivoBot is running\. Open (\S+)/, 60_000);
  if (launch) {
    const html = await fetch(`${new URL(launch[1] ?? "").origin}/`).then((r) => r.text());
    if (html.includes("planted page")) found.push("the daemon served the planted web folder");
    else if (!html.includes('<div id="root"')) found.push("the daemon served no web app");
  } else {
    found.push(`the daemon did not start: ${errors.slice(-3).join(" | ")}`);
  }
  daemon.kill("SIGTERM");
  const gone = await waitGone(daemon.pid, 15_000);
  await Bun.sleep(500);
  if (!gone) found.push("the daemon did not stop");
  if (existsSync(marker)) found.push("the bunfig.toml preload ran");
  record(
    "planted bunfig.toml and .env are not loaded",
    found.length === 0,
    found.length ? found.join("; ") : "no preload ran, no planted variable was read",
  );
}

// --- no build paths ---------------------------------------------------------------------

// The programs must not name the home folder of whoever built them (app-build.ts remaps the
// Rust paths). Checked only when this run's home folder has a name to look for.
{
  const home = process.env.HOME ?? "";
  if (home.length > 1) {
    const hits = ["kivobot", "kivobotd"].filter((name) =>
      readFileSync(join(copy, "Contents", "MacOS", name)).includes(home),
    );
    record(
      "the programs do not name the build's home folder",
      hits.length === 0,
      hits.length ? `found in: ${hits.join(", ")}` : "kivobot, kivobotd",
    );
  }
}

// --- 1. the daemon by itself ------------------------------------------------------------

{
  const log: string[] = [];
  const started = performance.now();
  const daemon = Bun.spawn([join(copy, "Contents", "MacOS", "kivobotd")], {
    cwd: temp,
    env: baseEnv("data-daemon", port),
    stdout: "pipe",
    stderr: "pipe",
  });
  const wait = lineWatcher(daemon.stdout, log);
  const errors: string[] = [];
  lineWatcher(daemon.stderr, errors);
  const launch = await wait(/KivoBot is running\. Open (\S+)/, 60_000);
  const startMs = Math.round(performance.now() - started);
  record(
    "daemon started from the copy",
    launch !== null,
    launch ? `${startMs} ms to the launch line` : errors.join(" | "),
  );
  if (launch) {
    const url = launch[1] ?? "";
    const origin = new URL(url).origin;
    const html = await fetch(`${origin}/`).then((r) => r.text());
    const script = html.match(/src="(\/assets\/[^"]+\.js)"/)?.[1];
    const asset = script ? await fetch(`${origin}${script}`) : null;
    record(
      "web app served from the bundle",
      html.includes('<div id="root"') && asset?.status === 200,
      `${script ?? "no script tag"} → ${asset?.status ?? "-"}`,
    );
    const helpers = descendants(daemon.pid);
    const bunChild = helpers.find((p) => basename(p.command.split(" ")[0] ?? "") === "bun");
    if (shotsDir) {
      mkdirSync(shotsDir, { recursive: true });
      const text = await screenshotPage(url, join(shotsDir, "daemon-first-run")).catch(
        (e: Error) => `failed: ${e.message}`,
      );
      if (text.startsWith("skipped")) skipped("first-run screen in a browser", text);
      else record("first-run screen in a browser", !text.startsWith("failed"), text);
    }
    const later = descendants(daemon.pid);
    const all = [...helpers, ...later];
    record(
      "no bun process under the daemon",
      bunChild === undefined && !all.some((p) => /(^|\/)bun\s/.test(`${p.command} `)),
      `${all.length} child processes seen`,
    );
  }
  const stopAt = performance.now();
  daemon.kill("SIGTERM");
  const gone = await waitGone(daemon.pid, 15_000);
  await Bun.sleep(500);
  const left = leftovers(temp);
  record(
    "daemon stopped on SIGTERM, nothing left",
    gone && left.length === 0,
    `${Math.round(performance.now() - stopAt)} ms; left: ${left.map((p) => p.pid).join(", ") || "none"}`,
  );
  const dbFiles = readdirSync(join(temp, "data-daemon")).filter(
    (n) => n.endsWith(".db") || n.endsWith(".sqlite"),
  );
  record("migrations ran from the bundle", dbFiles.length > 0, dbFiles.join(", "));
}

// --- 2. the whole app -------------------------------------------------------------------

{
  const log: string[] = [];
  const started = performance.now();
  const app = Bun.spawn([join(copy, "Contents", "MacOS", "kivobot")], {
    cwd: temp,
    env: { ...baseEnv("data-app", port + 1), KIVOBOT_DESKTOP_OPEN_DRY_RUN: "1" },
    stdout: "pipe",
    stderr: "pipe",
  });
  const wait = lineWatcher(app.stdout, log);
  lineWatcher(app.stderr, log);
  const ready = await wait(/KivoBot app: daemon ready \((\w+)\)/, 60_000);
  const readyMs = Math.round(performance.now() - started);
  const page = await wait(/KivoBot app: page ready\./, 30_000);
  const pageMs = Math.round(performance.now() - started);
  const pidLine = await wait(/started the daemon, pid (\d+)/, 1_000);
  const daemonPid = Number(pidLine?.[1] ?? 0);
  const usedBundled = log.some((l) => l.includes(join(copy, "Contents", "MacOS", "kivobotd")));
  record(
    "app started its bundled daemon",
    ready?.[1] === "started" && usedBundled,
    `${readyMs} ms to daemon ready, pid ${daemonPid || "?"}`,
  );
  record(
    "window loaded the web app",
    page !== null,
    `${pageMs} ms from launch to page ready (cold start)`,
  );
  if (shotsDir && page) {
    await Bun.sleep(2_000);
    const id = windowId(app.pid);
    const file = join(shotsDir, "app-window.png");
    const shot =
      id === null ? null : Bun.spawnSync(["/usr/sbin/screencapture", "-x", "-o", `-l${id}`, file]);
    if (shot?.exitCode === 0) record("window screenshot", true, file);
    else
      skipped(
        "window screenshot",
        id === null
          ? "macOS gave no window id"
          : `window ${id}: ${shot?.stderr.toString().trim() || "refused"} (this terminal needs Screen Recording permission)`,
      );
  }
  app.kill("SIGTERM");
  const appGone = await waitGone(app.pid, 10_000);
  const daemonGone = daemonPid > 0 ? await waitGone(daemonPid, 15_000) : false;
  await Bun.sleep(500);
  const left = leftovers(temp);
  record(
    "app and its daemon gone, nothing left",
    appGone && daemonGone && left.length === 0,
    `left: ${left.map((p) => `${p.pid} ${p.command.slice(0, 60)}`).join("; ") || "none"}`,
  );
  if (!ready || !page) console.log(log.slice(-20).join("\n"));
}

// --- report -----------------------------------------------------------------------------

if (keep) console.log(`\nKept ${temp}`);
else rmSync(temp, { recursive: true, force: true });
const failed = rows.filter((r) => !r.ok);
console.log(
  `\napp:smoke: ${failed.length === 0 ? "ok" : `FAILED (${failed.length})`}, ${rows.length - failed.length}/${rows.length} checks`,
);
process.exit(failed.length === 0 ? 0 : 1);

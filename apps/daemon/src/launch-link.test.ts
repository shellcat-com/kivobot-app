import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { LocalAuth } from "./http/auth";
import {
  DAEMON_INFO_FILE,
  LAUNCH_LINK_TTL_MS,
  LAUNCH_SECRET_HEADER,
  launchRequestOk,
  readDaemonInfo,
  requestLaunchLink,
  writeDaemonInfo,
} from "./http/launch-link";
import { signIn } from "./testing/ws-client";

// The Mac app's reuse path (T36): a second `main.ts --reuse` on a data folder that a live
// daemon holds prints a fresh launch link from that daemon and exits 0.

const MAIN = join(import.meta.dir, "main.ts");

function daemonEnv(dir: string): Record<string, string | undefined> {
  return {
    ...process.env,
    KIVOBOT_DEV: "1",
    KIVOBOT_PORT: "0",
    KIVOBOT_DATA_DIR: dir,
    KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
    KIVOBOT_WEB_DIR: join(dir, "no-web"),
    KIVOBOT_OPEN: "0",
    // Never probe the real engines on this Mac from a test.
    KIVOBOT_ENGINES: "none",
  };
}

async function firstLine(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  let out = "";
  while (!out.includes("\n")) {
    const { value, done } = await reader.read();
    if (done) break;
    out += new TextDecoder().decode(value);
  }
  reader.releaseLock();
  return out.split("\n")[0] ?? "";
}

describe("launchRequestOk", () => {
  const url = "http://127.0.0.1:1/auth/launch-link";
  test("needs the secret and no Origin header", () => {
    const ok = new Request(url, { method: "POST", headers: { [LAUNCH_SECRET_HEADER]: "s3cret" } });
    expect(launchRequestOk(ok, "s3cret")).toBe(true);
    const wrong = new Request(url, { method: "POST", headers: { [LAUNCH_SECRET_HEADER]: "nope" } });
    expect(launchRequestOk(wrong, "s3cret")).toBe(false);
    const none = new Request(url, { method: "POST" });
    expect(launchRequestOk(none, "s3cret")).toBe(false);
    const page = new Request(url, {
      method: "POST",
      headers: { [LAUNCH_SECRET_HEADER]: "s3cret", origin: "http://127.0.0.1:1" },
    });
    expect(launchRequestOk(page, "s3cret")).toBe(false);
  });
});

describe("requestLaunchLink", () => {
  function folderWith(info: object): string {
    const dir = mkdtempSync(join(tmpdir(), "kivobotd-info-"));
    writeFileSync(join(dir, DAEMON_INFO_FILE), JSON.stringify(info));
    return dir;
  }
  const answer = (url: string) =>
    (async () => Response.json({ ok: true, url })) as unknown as typeof fetch;

  test("a file that names another pid than the lock holder is stale and not asked", async () => {
    const dir = folderWith({ pid: 111, port: 47460, secret: "s" });
    let asked = 0;
    const fetchImpl = (async () => {
      asked++;
      return Response.json({ ok: true, url: "http://127.0.0.1:47460/#k=a" });
    }) as unknown as typeof fetch;
    expect(await requestLaunchLink(dir, 222, fetchImpl)).toBeNull();
    expect(asked).toBe(0);
    expect(await requestLaunchLink(dir, 111, fetchImpl)).toBe("http://127.0.0.1:47460/#k=a");
    rmSync(dir, { recursive: true, force: true });
  });

  test("a link for another address or port is refused", async () => {
    const dir = folderWith({ pid: 111, port: 47460, secret: "s" });
    for (const url of [
      "http://127.0.0.1:47461/#k=a",
      "http://localhost:47460/#k=a",
      "https://127.0.0.1:47460/#k=a",
      "http://127.0.0.1:4746/#k=a",
      "http://127.0.0.1:47460.evil.example/#k=a",
    ]) {
      expect(await requestLaunchLink(dir, 111, answer(url))).toBeNull();
    }
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("writeDaemonInfo", () => {
  test("a file that cannot be replaced is reported, not thrown", () => {
    const dir = mkdtempSync(join(tmpdir(), "kivobotd-info-"));
    // A folder in the file's place: unlink fails with something other than ENOENT.
    mkdirSync(join(dir, DAEMON_INFO_FILE));
    const info = writeDaemonInfo(dir, { pid: 1, port: 2, secret: "s" });
    expect(info.written).toBe(false);
    expect(() => info.remove()).not.toThrow();
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("launch keys from the route", () => {
  test("expire when unused", () => {
    let now = 1_000_000;
    const auth = new LocalAuth(1, {
      sessions: { get: () => null, set: () => {} },
      now: () => now,
    });
    const timed = auth.issueLaunchKey(LAUNCH_LINK_TTL_MS);
    const fresh = auth.issueLaunchKey(LAUNCH_LINK_TTL_MS);
    const forever = auth.issueLaunchKey();
    now += LAUNCH_LINK_TTL_MS - 1;
    expect(auth.exchange(fresh)).not.toBeNull();
    now += 2;
    expect(auth.exchange(timed)).toBeNull();
    expect(auth.exchange(forever)).not.toBeNull();
  });
});

describe("main.ts --reuse", () => {
  test("a second start reuses the running daemon and gets a working link", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kivobotd-reuse-"));
    const first = Bun.spawn(["bun", "run", MAIN], {
      env: daemonEnv(dir),
      stdout: "pipe",
      stderr: "ignore",
    });
    try {
      const line = await firstLine(first.stdout);
      expect(line).toStartWith("KivoBot is running. Open http://127.0.0.1:");
      const origin = new URL(line.replace(/^.*Open /, "")).origin;

      const info = readDaemonInfo(dir);
      expect(info?.pid).toBe(first.pid);
      expect(info?.port).toBe(Number(new URL(origin).port));
      expect(statSync(join(dir, DAEMON_INFO_FILE)).mode & 0o777).toBe(0o600);

      // The route refuses a page and a wrong secret.
      const fromPage = await fetch(`${origin}/auth/launch-link`, {
        method: "POST",
        headers: { [LAUNCH_SECRET_HEADER]: info?.secret ?? "", origin },
      });
      expect(fromPage.status).toBe(403);
      const wrong = await fetch(`${origin}/auth/launch-link`, {
        method: "POST",
        headers: { [LAUNCH_SECRET_HEADER]: "wrong" },
      });
      expect(wrong.status).toBe(403);

      // Without --reuse a second start still refuses.
      const plain = Bun.spawn(["bun", "run", MAIN], {
        env: daemonEnv(dir),
        stdout: "ignore",
        stderr: "ignore",
      });
      expect(await plain.exited).toBe(1);

      const second = Bun.spawn(["bun", "run", MAIN, "--reuse"], {
        env: daemonEnv(dir),
        stdout: "pipe",
        stderr: "ignore",
      });
      const reused = await firstLine(second.stdout);
      expect(await second.exited).toBe(0);
      expect(reused).toStartWith(`KivoBot is already running. Open ${origin}/#k=`);
      const cookie = await signIn(reused.replace(/^.*Open /, ""));
      expect(cookie).toStartWith("kivobot_session=");
    } finally {
      first.kill("SIGTERM");
      await first.exited;
    }
    // A clean stop removes the info file with the lock.
    expect(existsSync(join(dir, DAEMON_INFO_FILE))).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  }, 30_000);
});

describe("main.ts with the app gone (T46)", () => {
  test("an app that is gone before the daemon's first line: it exits at once", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kivobotd-orphan-"));
    // A pid that is not this daemon's parent, as when the app died during start-up.
    const child = Bun.spawn(["bun", "run", MAIN], {
      env: { ...daemonEnv(dir), KIVOBOT_EXIT_WITH_PARENT: "1", KIVOBOT_PARENT_PID: "999999" },
      stdout: "pipe",
      stderr: "ignore",
    });
    expect(await child.exited).toBe(0);
    expect(await new Response(child.stdout).text()).toBe("");
    expect(existsSync(join(dir, DAEMON_INFO_FILE))).toBe(false);
    rmSync(dir, { recursive: true, force: true });
  }, 30_000);

  test("an app that goes while the daemon runs: it stops cleanly", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kivobotd-orphan-"));
    const out = join(dir, "out.txt");
    // A shell stands in for the app: it starts the daemon, waits for its line, and ends.
    const shell = Bun.spawn(
      [
        "sh",
        "-c",
        `bun run "${MAIN}" > "${out}" 2>&1 & i=0; while [ $i -lt 100 ] && ! grep -q "Open" "${out}" 2>/dev/null; do sleep 0.1; i=$((i+1)); done`,
      ],
      { env: { ...daemonEnv(dir), KIVOBOT_EXIT_WITH_PARENT: "1" } },
    );
    expect(await shell.exited).toBe(0);
    expect(existsSync(join(dir, DAEMON_INFO_FILE))).toBe(true);
    const until = Date.now() + 10_000;
    while (existsSync(join(dir, DAEMON_INFO_FILE)) && Date.now() < until) await Bun.sleep(100);
    // A clean stop removes the info file with the lock.
    expect(existsSync(join(dir, DAEMON_INFO_FILE))).toBe(false);
    expect(await Bun.file(out).text()).toContain("the app that started it is gone");
    rmSync(dir, { recursive: true, force: true });
  }, 30_000);

  test("--reuse against a daemon that is stopping starts in its place", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kivobotd-orphan-"));
    const first = Bun.spawn(["bun", "run", MAIN], {
      env: daemonEnv(dir),
      stdout: "pipe",
      stderr: "ignore",
    });
    expect(await firstLine(first.stdout)).toStartWith("KivoBot is running.");
    first.kill("SIGTERM");
    const second = Bun.spawn(["bun", "run", MAIN, "--reuse"], {
      env: daemonEnv(dir),
      stdout: "pipe",
      stderr: "ignore",
    });
    try {
      // Never a link from the daemon on its way out, and never a failed start.
      expect(await firstLine(second.stdout)).toStartWith("KivoBot is running. Open");
      await first.exited;
    } finally {
      second.kill("SIGTERM");
      await second.exited;
    }
    rmSync(dir, { recursive: true, force: true });
  }, 40_000);
});

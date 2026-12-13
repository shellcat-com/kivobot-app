import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Item } from "@kivobot/contracts";
import { signIn, TestClient } from "./testing/ws-client";

// Restart recovery against a real daemon process (master plan 4.5 and J15). The first
// process is killed with SIGKILL in the middle of a reply, so nothing runs at shutdown.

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
    KIVOBOT_MOCK_DELAY_SCALE: "0.25",
    // Never probe the real engines on this Mac from a test.
    KIVOBOT_ENGINES: "none",
  };
}

async function spawnDaemon(dir: string, cookie?: string) {
  const proc = Bun.spawn(["bun", "run", MAIN], {
    env: daemonEnv(dir),
    stdout: "pipe",
    stderr: "ignore",
  });
  const reader = proc.stdout.getReader();
  let out = "";
  while (!out.includes("\n")) {
    const { value, done } = await reader.read();
    if (done) throw new Error(`daemon exited: ${out}`);
    out += new TextDecoder().decode(value);
  }
  reader.releaseLock();
  const launchUrl = /Open (http:\/\/\S+)/.exec(out)?.[1];
  if (!launchUrl) throw new Error(`no launch address in: ${out}`);
  const origin = new URL(launchUrl).origin;
  const session = cookie ?? (await signIn(launchUrl));
  const client = await TestClient.connect(origin, session);
  const snap = await client.request("app.snapshot", {});
  await client.request("app.subscribe", { sinceSeq: snap.lastSeq });
  return { proc, client, snap, cookie: session };
}

describe("restart recovery", () => {
  test("after a kill mid-reply, bots and history stay, the run is interrupted, and nothing reruns", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kivobotd-restart-"));
    try {
      const first = await spawnDaemon(dir);
      const bot = await first.client.request("bots.create", {
        name: "Kivo",
        avatar: { shape: "crane", color: "teal" },
        connectionId: "mock-a",
      });
      const done = await first.client.request("chat.send", {
        botId: bot.id,
        text: "/mock hello",
        clientId: "1",
      });
      await first.client.until(() =>
        first.client.events.some(
          (e) =>
            e.e.type === "run.updated" &&
            e.e.run.id === done.run.id &&
            e.e.run.status === "completed",
        ),
      );
      const { run } = await first.client.request("chat.send", {
        botId: bot.id,
        text: "/mock long",
        clientId: "2",
      });
      await first.client.until(
        () => first.client.live.filter((e) => e.type === "item.delta").length > 30,
      );
      // Give the once-a-second save a chance to run, then kill the process outright.
      await Bun.sleep(1_200);
      first.proc.kill("SIGKILL");
      await first.proc.exited;

      // The first page's cookie still opens the socket on the new process.
      const second = await spawnDaemon(dir, first.cookie);
      expect(second.snap.bots.map((b) => b.id)).toEqual([bot.id]);
      expect(second.snap.bots[0]?.status.state).toBe("idle");

      const interrupted = await second.client.request("runs.get", { id: run.id });
      expect(interrupted.run.status).toBe("interrupted");
      expect(interrupted.run.endedAt).not.toBeNull();

      const { items } = await second.client.request("chat.history", { botId: bot.id, limit: 50 });
      const kinds = items.map((i) => (i.kind === "note" ? `note:${i.note}` : i.kind));
      expect(kinds).toEqual([
        "user_message",
        "bot_message",
        "user_message",
        "reasoning",
        "bot_message",
        "note:run_interrupted",
      ]);
      const partial = items[4] as Extract<Item, { kind: "bot_message" }>;
      expect(partial.streaming).toBe(false);
      expect(partial.text.length).toBeGreaterThan(0);
      expect((await second.client.request("runs.get", { id: done.run.id })).run.status).toBe(
        "completed",
      );

      // Nothing started again on its own, and the bot still works.
      await Bun.sleep(300);
      expect(
        second.client.events.some(
          (e) => e.e.type === "run.updated" && e.e.run.status === "starting",
        ),
      ).toBe(false);
      const next = await second.client.request("chat.send", {
        botId: bot.id,
        text: "/mock hello",
        clientId: "3",
      });
      await second.client.until(() =>
        second.client.events.some(
          (e) =>
            e.e.type === "run.updated" &&
            e.e.run.id === next.run.id &&
            e.e.run.status === "completed",
        ),
      );
      second.client.close();
      second.proc.kill("SIGTERM");
      await second.proc.exited;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("one daemon per data folder", () => {
  test("a second process on the same data folder exits with a clear message", async () => {
    const dir = mkdtempSync(join(tmpdir(), "kivobotd-lock-"));
    try {
      const first = await spawnDaemon(dir);
      const second = Bun.spawn(["bun", "run", MAIN], {
        env: daemonEnv(dir),
        stdout: "pipe",
        stderr: "pipe",
      });
      const code = await second.exited;
      const stderr = await new Response(second.stderr).text();
      expect(code).toBe(1);
      expect(stderr).toContain(
        `KivoBot did not start. Another KivoBot is already running on this data folder (process ${first.proc.pid}).`,
      );
      // The first daemon is untouched and still answers.
      expect((await first.client.request("connections.list", {})).connections).toHaveLength(3);
      first.client.close();
      first.proc.kill("SIGTERM");
      await first.proc.exited;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 30_000);
});

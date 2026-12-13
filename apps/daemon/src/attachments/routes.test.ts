// The attachment routes, chat.send with attachments, and snapshots.capture, on a real daemon
// with the mock engine. screencapture and the Screen Recording check are fakes: no test
// captures the screen.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ATTACHMENT_LIMITS, type Attachment, type Bot, type Item } from "@kivobot/contracts";
import { configFromEnv } from "../config";
import { type Daemon, startDaemon } from "../server";
import { type RpcError_, signIn, TestClient } from "../testing/ws-client";
import type { SnapshotPorts } from "./snapshot";

const silent = { info() {}, warn() {}, error() {} };
const avatar = { shape: "kite", color: "sky" } as const;
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

/** A fake Mac: the test sets what the permission check says and what screencapture does. */
class FakeMac implements SnapshotPorts {
  platform = "darwin";
  access = true;
  requested = 0;
  runs: string[][] = [];
  /** What the fake screencapture does with the file it was given. */
  behave: "capture" | "cancel" | "deny" | "hang" | "timeout" = "capture";
  release: (() => void) | null = null;
  /** Set when a run's signal aborted: the page went away. */
  aborted = 0;
  hasScreenAccess = () => this.access;
  requestScreenAccess = () => {
    this.requested++;
  };
  run = async (argv: string[], _timeoutMs: number, signal?: AbortSignal) => {
    this.runs.push(argv);
    const file = argv.at(-1) as string;
    if (this.behave === "capture") writeFileSync(file, PNG);
    if (this.behave === "hang") {
      await new Promise<void>((r) => {
        this.release = r;
        signal?.addEventListener("abort", () => {
          this.aborted++;
          r();
        });
      });
    }
    if (this.behave === "timeout") {
      // A picture that lands as the time runs out is not kept.
      writeFileSync(file, PNG);
      return { code: null, stderr: "", timedOut: true };
    }
    if (this.behave === "deny") {
      return {
        code: 1,
        stderr: "screencapture: could not create image from window",
        timedOut: false,
      };
    }
    return { code: this.behave === "cancel" ? 1 : 0, stderr: "", timedOut: false };
  };
  now = () => new Date(2026, 10, 23, 16, 40, 12);
}

let dir: string;
let daemon: Daemon;
let cookie: string;
let c: TestClient;
let bot: Bot;
let other: Bot;
const mac = new FakeMac();
const opened: string[][] = [];

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "kivobotd-attach-"));
  const config = configFromEnv({
    KIVOBOT_DEV: "1",
    KIVOBOT_PORT: "0",
    KIVOBOT_DATA_DIR: dir,
    KIVOBOT_WORKSPACE_DIR: join(dir, "workspaces"),
    KIVOBOT_WEB_DIR: join(dir, "no-web"),
    KIVOBOT_MOCK_DELAY_SCALE: "0",
  });
  daemon = await startDaemon(config, {
    log: silent,
    connectionCatalog: [],
    snapshots: mac,
    open: async (args) => {
      opened.push(args);
      return 0;
    },
  });
  cookie = await signIn(daemon.launchUrl());
  c = await TestClient.connect(daemon.origin, cookie);
  const snap = await c.request("app.snapshot", {});
  await c.request("app.subscribe", { sinceSeq: snap.lastSeq });
  bot = await c.request("bots.create", { name: "Scout", avatar, connectionId: "mock-a" });
  other = await c.request("bots.create", { name: "Other", avatar, connectionId: "mock-a" });
});

afterAll(async () => {
  c.close();
  await daemon.stop();
  rmSync(dir, { recursive: true, force: true });
});

function upload(
  file: Blob,
  name: string,
  options: { botId?: string; cookie?: string; origin?: string } = {},
): Promise<Response> {
  const form = new FormData();
  form.set("botId", options.botId ?? bot.id);
  form.set("file", file, name);
  return fetch(`${daemon.origin}/attachments/upload`, {
    method: "POST",
    headers: { cookie: options.cookie ?? cookie, origin: options.origin ?? daemon.origin },
    body: form,
  });
}

async function uploaded(file: Blob, name: string, botId = bot.id): Promise<Attachment> {
  const res = await upload(file, name, { botId });
  if (res.status !== 200) throw new Error(`upload ${res.status}: ${await res.text()}`);
  return ((await res.json()) as { attachment: Attachment }).attachment;
}

async function rpcError(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as RpcError_).error.code;
  }
  return "none";
}

describe("POST /attachments/upload", () => {
  test("needs the session cookie and the daemon's own origin", async () => {
    const png = new Blob([PNG], { type: "image/png" });
    expect((await upload(png, "a.png", { cookie: "kivobot_session=nope" })).status).toBe(401);
    expect((await upload(png, "a.png", { origin: "https://evil.example" })).status).toBe(401);
  });

  test("stores an image for the bot and serves it back to a signed-in page", async () => {
    const a = await uploaded(new Blob([PNG], { type: "image/png" }), "screen.png");
    expect(a).toMatchObject({ name: "screen.png", kind: "image", mime: "image/png", bytes: 12 });
    const res = await fetch(`${daemon.origin}/attachments/${bot.id}/${a.id}`, {
      headers: { cookie },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("image/png");
    expect(res.headers.get("content-security-policy")).toBe("default-src 'none'; sandbox");
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(PNG);
    const anon = await fetch(`${daemon.origin}/attachments/${bot.id}/${a.id}`);
    expect(anon.status).toBe(401);
  });

  test("a file is always served as a download, never as a page", async () => {
    const html = new Blob(["<script>alert(1)</script>"], { type: "text/html" });
    const a = await uploaded(html, "page.html");
    expect(a.kind).toBe("file");
    const res = await fetch(`${daemon.origin}/attachments/${bot.id}/${a.id}`, {
      headers: { cookie },
    });
    expect(res.headers.get("content-type")).toBe("application/octet-stream");
    expect(res.headers.get("content-disposition")).toBe(
      `attachment; filename="page.html"; filename*=UTF-8''page.html`,
    );
  });

  test("refuses a file over 20 MB, a fake image, and an unknown bot, in words", async () => {
    const big = new Blob([new Uint8Array(ATTACHMENT_LIMITS.fileBytes + 1)]);
    const tooBig = await upload(big, "big.bin");
    expect(tooBig.status).toBe(413);
    expect(await tooBig.json()).toMatchObject({ problem: "too_big" });
    const fake = await upload(new Blob(["text"], { type: "image/png" }), "x.png");
    expect(fake.status).toBe(400);
    expect(await fake.json()).toMatchObject({ problem: "wrong_type" });
    const nobody = await upload(new Blob([PNG]), "a.png", { botId: "01KNOBODY00000000000000000" });
    expect(nobody.status).toBe(404);
    const outside = await upload(new Blob([PNG]), "a.png", { botId: "../../tmp" });
    expect(outside.status).toBe(404);
  });

  test("an upload with no length (chunked) is refused before it is read", async () => {
    const form = new FormData();
    form.set("botId", bot.id);
    form.set("file", new Blob([PNG]), "a.png");
    const body = await new Response(form).arrayBuffer();
    const type = new Response(form).headers.get("content-type") ?? "";
    const stream = new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array(body));
        controller.close();
      },
    });
    const res = await fetch(`${daemon.origin}/attachments/upload`, {
      method: "POST",
      headers: { cookie, origin: daemon.origin, "content-type": type },
      body: stream,
      // The refused body is never read, so this connection is not reused.
      keepalive: false,
    });
    expect(res.status).toBe(411);
  });

  test("an unsent upload is cached briefly; a sent one for good", async () => {
    const a = await uploaded(new Blob([PNG], { type: "image/png" }), "cache.png");
    const get = () =>
      fetch(`${daemon.origin}/attachments/${bot.id}/${a.id}`, { headers: { cookie } });
    expect((await get()).headers.get("cache-control")).toBe("private, max-age=300");
    await c.request("chat.send", {
      botId: bot.id,
      text: "cache",
      clientId: "cache-check",
      attachments: [a.id],
    });
    expect((await get()).headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
  });

  test("ids only: a path in the address is not found", async () => {
    for (const path of [`${bot.id}/..%2F..%2Fkivobot.db`, `${bot.id}/x.json`, `..%2F${bot.id}/x`]) {
      const res = await fetch(`${daemon.origin}/attachments/${path}`, { headers: { cookie } });
      expect(res.status).toBe(404);
    }
  });
});

describe("chat.send with attachments", () => {
  test("the message carries them, the engine gets them, and they can no longer be removed", async () => {
    const image = await uploaded(new Blob([PNG], { type: "image/png" }), "screen.png");
    const file = await uploaded(new Blob(["a,b\n"], { type: "text/csv" }), "data.csv");
    const sent = await c.request("chat.send", {
      botId: bot.id,
      text: "",
      clientId: "with-attachments",
      attachments: [image.id, file.id],
    });
    const item = sent.item as Extract<Item, { kind: "user_message" }>;
    expect(item.attachments?.map((a) => a.id)).toEqual([image.id, file.id]);
    // The mock engine echoes what it got.
    await c.until(
      () =>
        c.events.some(
          ({ e }) =>
            e.type === "item.updated" &&
            e.item.kind === "bot_message" &&
            !e.item.streaming &&
            e.item.text.includes(
              "You sent 2 attachments: screen.png (image, 12 B), data.csv (file, 4 B).",
            ),
        ) ||
        c.events.some(
          ({ e }) =>
            e.type === "item.added" &&
            e.item.kind === "bot_message" &&
            e.item.text.includes("You sent 2 attachments"),
        ),
    );
    const remove = await fetch(`${daemon.origin}/attachments/${bot.id}/${image.id}`, {
      method: "DELETE",
      headers: { cookie, origin: daemon.origin },
    });
    expect(remove.status).toBe(409);
  });

  test("an unsent upload can be removed when its chip is removed", async () => {
    const a = await uploaded(new Blob([PNG]), "drop.png");
    const res = await fetch(`${daemon.origin}/attachments/${bot.id}/${a.id}`, {
      method: "DELETE",
      headers: { cookie, origin: daemon.origin },
    });
    expect(res.status).toBe(200);
    const again = await fetch(`${daemon.origin}/attachments/${bot.id}/${a.id}`, {
      headers: { cookie },
    });
    expect(again.status).toBe(404);
  });

  test("another bot's attachment, a missing one, and Ask once with attachments are refused", async () => {
    const theirs = await uploaded(new Blob([PNG]), "theirs.png", other.id);
    const send = (attachments: string[], extra = {}) =>
      c.request("chat.send", {
        botId: bot.id,
        text: "hi",
        clientId: crypto.randomUUID(),
        attachments,
        ...extra,
      });
    expect(await rpcError(send([theirs.id]))).toBe("not_found");
    expect(await rpcError(send(["01KATTACH00000000000000009"]))).toBe("not_found");
    const mine = await uploaded(new Blob([PNG]), "mine.png");
    expect(await rpcError(send([mine.id], { once: { connectionId: "mock-b" } }))).toBe("invalid");
    const eleven = Array.from({ length: 11 }, () => mine.id);
    expect(await rpcError(send(eleven))).toBe("invalid");
  });

  test("Reveal in Finder opens the stored copy's folder", async () => {
    const a = await uploaded(new Blob(["x"]), "notes.txt");
    const res = await fetch(`${daemon.origin}/attachments/${bot.id}/${a.id}/reveal`, {
      method: "POST",
      headers: { cookie, origin: daemon.origin },
    });
    expect(res.status).toBe(200);
    expect(opened.at(-1)).toEqual(["-R", join(dir, a.path)]);
  });
});

describe("cleanup", () => {
  test("deleting a bot removes its attachments folder", async () => {
    const gone = await c.request("bots.create", { name: "Gone", avatar, connectionId: "mock-a" });
    await uploaded(new Blob([PNG]), "x.png", gone.id);
    expect(existsSync(join(dir, "attachments", gone.id))).toBe(true);
    await c.request("bots.delete", { id: gone.id });
    await c.until(() => !existsSync(join(dir, "attachments", gone.id)));
  });
});

describe("snapshots.capture (screencapture is a fake)", () => {
  test("a captured window becomes an image attachment for the bot", async () => {
    mac.behave = "capture";
    const result = await c.request("snapshots.capture", { botId: bot.id });
    expect(result.outcome).toBe("captured");
    expect(result.attachment).toMatchObject({
      kind: "image",
      mime: "image/png",
      name: "snapshot-2026-11-23-164012.png",
    });
    const argv = mac.runs.at(-1) ?? [];
    expect(argv.slice(0, 6)).toEqual(["/usr/sbin/screencapture", "-i", "-W", "-x", "-t", "png"]);
    expect(argv.at(-1)).toBe(join(dir, result.attachment?.path ?? ""));
  });

  test("Esc writes nothing, and the outcome is cancelled", async () => {
    mac.behave = "cancel";
    expect(await c.request("snapshots.capture", { botId: bot.id })).toEqual({
      outcome: "cancelled",
      attachment: null,
    });
  });

  test("without Screen Recording it asks macOS once and says so, without capturing", async () => {
    mac.access = false;
    const runs = mac.runs.length;
    expect(await c.request("snapshots.capture", { botId: bot.id })).toEqual({
      outcome: "needs_permission",
      attachment: null,
    });
    expect(mac.requested).toBe(1);
    expect(mac.runs.length).toBe(runs);
    mac.access = true;
    mac.behave = "deny";
    expect((await c.request("snapshots.capture", { botId: bot.id })).outcome).toBe(
      "needs_permission",
    );
  });

  test("one snapshot at a time", async () => {
    mac.behave = "hang";
    const first = c.request("snapshots.capture", { botId: bot.id });
    await c.until(() => mac.release !== null);
    expect(await rpcError(c.request("snapshots.capture", { botId: bot.id }))).toBe("conflict");
    mac.release?.();
    mac.release = null;
    expect((await first).outcome).toBe("cancelled");
  });

  test("no window picked in time: timed out, and nothing is kept", async () => {
    mac.behave = "timeout";
    const before = readdirSync(join(dir, "attachments", bot.id)).length;
    expect(await c.request("snapshots.capture", { botId: bot.id })).toEqual({
      outcome: "timed_out",
      attachment: null,
    });
    expect(readdirSync(join(dir, "attachments", bot.id)).length).toBe(before);
  });

  test("the capture is called off when the page that asked goes away", async () => {
    mac.behave = "hang";
    mac.release = null;
    const other = await TestClient.connect(daemon.origin, cookie);
    void other.request("snapshots.capture", { botId: bot.id }).catch(() => {});
    await c.until(() => mac.release !== null);
    other.close();
    await c.until(() => mac.aborted === 1);
    mac.release = null;
    // The next capture is free to run.
    mac.behave = "cancel";
    expect((await c.request("snapshots.capture", { botId: bot.id })).outcome).toBe("cancelled");
  });

  test("not on macOS, and not for a bot that is gone", async () => {
    expect(
      await rpcError(c.request("snapshots.capture", { botId: "01KNOBODY00000000000000000" })),
    ).toBe("not_found");
    mac.platform = "linux";
    expect(await rpcError(c.request("snapshots.capture", { botId: bot.id }))).toBe(
      "not_implemented",
    );
    mac.platform = "darwin";
  });

  test("the settings button opens the Screen Recording page", async () => {
    const res = await fetch(`${daemon.origin}/attachments/screen-settings`, {
      method: "POST",
      headers: { cookie, origin: daemon.origin },
    });
    expect(res.status).toBe(200);
    expect(opened.at(-1)).toEqual([
      "x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture",
    ]);
  });
});

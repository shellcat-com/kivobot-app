import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { deflateSync } from "node:zlib";
import { expect, type Page, test } from "@playwright/test";
import { chatLog, composer } from "./support/app";

// T37: attachments and snapshots. The paperclip, paste, and drag and drop add files to the
// draft as chips; limits and wrong types are refused in words; a sent message shows its
// pictures as thumbnails that open larger and its files as rows; the mock engine echoes what
// it got; a model that cannot see images says so in the chat. The camera and the palette's
// "Snapshot a window" run a fake screencapture (KIVOBOT_FAKE_SNAPSHOT): first the Screen
// Recording notice, then a captured picture. Nothing captures the screen.
// Runs against its own daemon (47470) and Vite (47471), the ports of task T37, with only the
// mock connections. Screenshots go to .artifacts/t37/.

const root = resolve(import.meta.dirname, "..", "..");
const DAEMON_PORT = Number(process.env.T37_DAEMON_PORT ?? 47470);
const VITE_PORT = Number(process.env.T37_VITE_PORT ?? 47471);
const ORIGIN = `http://127.0.0.1:${VITE_PORT}`;
const SHOTS = join(root, ".artifacts/t37");

let daemon: ChildProcess | null = null;
let vite: ChildProcess | null = null;
let dataDir = "";
let page: Page;

test.describe.configure({ mode: "serial" });

function waitFor(proc: ChildProcess, pattern: RegExp, what: string): Promise<RegExpExecArray> {
  return new Promise((resolveMatch, reject) => {
    let out = "";
    const timer = setTimeout(() => reject(new Error(`${what} did not start.\n${out}`)), 30_000);
    const onData = (chunk: Buffer) => {
      out += chunk.toString();
      const match = pattern.exec(out);
      if (match) {
        clearTimeout(timer);
        resolveMatch(match);
      }
    };
    proc.stdout?.on("data", onData);
    proc.stderr?.on("data", onData);
    proc.once("exit", () => reject(new Error(`${what} stopped.\n${out}`)));
  });
}

/** A small PNG of one colour, drawn here so the test needs no file on disk. */
function png(width: number, height: number, rgb: [number, number, number]): Buffer {
  const row = Buffer.alloc(1 + width * 3);
  for (let x = 0; x < width; x++) row.set(rgb, 1 + x * 3);
  const raw = Buffer.concat(Array.from({ length: height }, () => row));
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf: Buffer) => {
    let c = 0xffffffff;
    for (const b of buf) c = (crcTable[(c ^ b) & 0xff] as number) ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
    const sum = Buffer.alloc(4);
    sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const chips = () => page.getByTestId("attachment-chip");
const input = () => page.getByTestId("attachment-input");

test.beforeAll(async ({ browser }) => {
  dataDir = mkdtempSync(join(tmpdir(), "kivobot-e2e-t37-"));
  daemon = spawn("bun", ["run", join(root, "apps/daemon/src/main.ts")], {
    cwd: root,
    env: {
      ...process.env,
      KIVOBOT_DEV: "1",
      KIVOBOT_ENGINES: "none",
      KIVOBOT_PORT: String(DAEMON_PORT),
      KIVOBOT_DATA_DIR: dataDir,
      KIVOBOT_WORKSPACE_DIR: join(dataDir, "workspaces"),
      KIVOBOT_DEV_ORIGINS: ORIGIN,
      KIVOBOT_OPEN: "0",
      KIVOBOT_MOCK_DELAY_SCALE: "0.2",
      // Never the real screencapture: once "no permission", then a drawn picture.
      KIVOBOT_FAKE_SNAPSHOT: "needs_permission,captured",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const launch = await waitFor(daemon, /Open (http:\/\/\S+)/, "The daemon");
  const launchKey = new URL(launch[1] ?? "").hash.replace(/^#k=/, "");
  vite = spawn("bun", ["x", "vite"], {
    cwd: join(root, "apps/web"),
    env: {
      ...process.env,
      KIVOBOT_VITE_PORT: String(VITE_PORT),
      KIVOBOT_DAEMON_PORT: String(DAEMON_PORT),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  await waitFor(vite, /ready in/, "Vite");

  page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(`${ORIGIN}/#k=${launchKey}`);
  await page.getByRole("button", { name: "Get started" }).click();
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByLabel("Your name").fill("Sam");
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Start chatting with Kivo" }).click();
  await expect(composer(page, "Kivo")).toBeVisible();
});

test.afterAll(async () => {
  await page?.close();
  for (const proc of [vite, daemon]) {
    if (proc && proc.exitCode === null) {
      const exited = new Promise((r) => proc.once("exit", r));
      proc.kill("SIGTERM");
      await Promise.race([exited, new Promise((r) => setTimeout(r, 10_000))]);
    }
  }
  rmSync(dataDir, { recursive: true, force: true });
});

async function setScheme(scheme: "Light" | "Dark") {
  await page.keyboard.press("ControlOrMeta+k");
  const palette = page.getByRole("dialog").filter({ has: page.getByRole("combobox") });
  await expect(palette).toBeVisible();
  await page.keyboard.type(`Colour scheme: ${scheme}`);
  await page.getByRole("option", { name: `Colour scheme: ${scheme}` }).click();
  await expect(page.locator("html")).toHaveAttribute("data-scheme", scheme.toLowerCase());
  await expect(palette).toBeHidden();
  await page.waitForTimeout(250);
}

async function shot(name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`), animations: "disabled" });
}

test("the paperclip adds files as chips; limits and wrong types are refused in words", async () => {
  await input().setInputFiles([
    { name: "blue.png", mimeType: "image/png", buffer: png(320, 200, [70, 110, 160]) },
    { name: "notes.txt", mimeType: "text/plain", buffer: Buffer.from("Line one\nLine two\n") },
  ]);
  await expect(chips()).toHaveCount(2);
  await expect(chips().filter({ hasText: "blue.png" })).toHaveAttribute("data-status", "ready");
  await expect(chips().filter({ hasText: "notes.txt" })).toContainText("18 B");

  await input().setInputFiles([
    {
      name: "big.bin",
      mimeType: "application/octet-stream",
      buffer: Buffer.alloc(20 * 1024 * 1024 + 1),
    },
    { name: "fake.png", mimeType: "image/png", buffer: Buffer.from("not a picture") },
  ]);
  const problems = page.getByTestId("attachment-problems");
  await expect(problems).toContainText("big.bin is larger than 20 MB. Attach a smaller file.");
  await expect(problems).toContainText("fake.png says it is a picture, but it is not a PNG");
  await expect(chips()).toHaveCount(2);
  await shot("composer-chips-and-errors-dark");
  await problems.getByRole("button", { name: "Dismiss" }).click();
  await expect(problems).toBeHidden();

  // Remove takes a chip out.
  await input().setInputFiles([
    { name: "spare.txt", mimeType: "text/plain", buffer: Buffer.from("x") },
  ]);
  await expect(chips()).toHaveCount(3);
  await page.getByRole("button", { name: "Remove spare.txt" }).click();
  await expect(chips()).toHaveCount(2);
});

test("paste an image and drop a file onto the chat", async () => {
  const pasted = png(200, 120, [180, 90, 60]).toString("base64");
  await composer(page, "Kivo").focus();
  await page.evaluate((b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const data = new DataTransfer();
    data.items.add(new File([bytes], "pasted.png", { type: "image/png" }));
    // Finder puts the file's name on the clipboard as text too; it must not be pasted.
    data.setData("text/plain", "pasted.png");
    const box = document.querySelector('[data-testid="composer-input"]');
    box?.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    );
  }, pasted);
  await expect(chips().filter({ hasText: "pasted.png" })).toHaveAttribute("data-status", "ready");
  await expect(composer(page, "Kivo")).toHaveValue("");
  await expect(page.getByTestId("attachment-announcer")).toHaveText("pasted.png is attached");

  // Drag over the chat: the drop sheet shows, then the drop adds the file.
  await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(["a,b\n1,2\n"], "table.csv", { type: "text/csv" }));
    const area = document.querySelector('[data-testid="chat-view"]');
    (window as unknown as { __drop: DataTransfer }).__drop = data;
    area?.dispatchEvent(
      new DragEvent("dragenter", { dataTransfer: data, bubbles: true, cancelable: true }),
    );
    area?.dispatchEvent(
      new DragEvent("dragover", { dataTransfer: data, bubbles: true, cancelable: true }),
    );
  });
  await expect(page.getByTestId("attachment-drop")).toBeVisible();
  await expect(page.getByTestId("attachment-drop")).toContainText(
    "Drop files to attach them to your message to Kivo",
  );
  await shot("drop-sheet-dark");
  await page.evaluate(() => {
    const data = (window as unknown as { __drop: DataTransfer }).__drop;
    const area = document.querySelector('[data-testid="chat-view"]');
    area?.dispatchEvent(
      new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }),
    );
  });
  await expect(page.getByTestId("attachment-drop")).toBeHidden();
  await expect(chips().filter({ hasText: "table.csv" })).toHaveAttribute("data-status", "ready");
  await expect(chips()).toHaveCount(4);

  // A file dropped outside the chat (on the roster) is blocked, so the tab stays on KivoBot.
  const url = page.url();
  const blocked = await page.evaluate(() => {
    const data = new DataTransfer();
    data.items.add(new File(["x"], "stray.txt", { type: "text/plain" }));
    const roster = document.querySelector("nav") ?? document.body;
    const drop = new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true });
    roster.dispatchEvent(drop);
    return drop.defaultPrevented;
  });
  expect(blocked).toBe(true);
  expect(page.url()).toBe(url);
  await expect(chips()).toHaveCount(4);
});

test("send: the message shows thumbnails and file rows, and the engine got them", async () => {
  const box = composer(page, "Kivo");
  await box.fill("What is in these?");
  await box.press("Enter");
  await expect(chips()).toHaveCount(0);
  const log = chatLog(page, "Kivo");
  const sent = log.getByTestId("message-attachments").last();
  await expect(sent.getByTestId("message-image")).toHaveCount(2);
  await expect(sent.getByTestId("message-file")).toHaveCount(2);
  await expect(sent.getByTestId("message-file").first()).toContainText("notes.txt");
  await expect(log).toContainText(
    /You sent 4 attachments: blue\.png \(image, \d+ K?B\), notes\.txt \(file, 18 B\), pasted\.png \(image, \d+ K?B\), table\.csv \(file, 8 B\)\./,
  );
  // A thumbnail loads from the daemon.
  const loaded = await sent
    .getByTestId("message-image")
    .first()
    .locator("img")
    .evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0);
  expect(loaded).toBe(true);
  await shot("chat-with-attachments-dark");

  // A thumbnail opens larger; Esc closes it.
  await sent.getByRole("button", { name: "Open blue.png larger" }).click();
  const viewer = page.getByRole("dialog", { name: "blue.png" });
  await expect(viewer).toBeVisible();
  await expect(viewer.getByRole("link", { name: "Download" })).toHaveAttribute(
    "href",
    /\/attachments\/.+\?download=1$/,
  );
  await shot("image-viewer-dark");
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();

  // A file downloads under its own name.
  const download = page.waitForEvent("download");
  await sent.getByRole("link", { name: "Download notes.txt" }).click();
  expect((await download).suggestedFilename()).toBe("notes.txt");
});

test("snapshot: the Screen Recording notice first, then a captured window", async () => {
  await page.getByRole("button", { name: "Snapshot a window" }).click();
  const notice = page.getByTestId("screen-permission");
  await expect(notice).toBeVisible();
  await expect(notice).toContainText("KivoBot can't see your windows yet");
  await expect(notice.getByRole("button", { name: "Open System Settings" })).toBeVisible();
  await shot("snapshot-permission-dark");
  await notice.getByRole("button", { name: "Dismiss" }).click();

  // From the palette this time.
  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("Snapshot a window");
  await page.getByRole("option", { name: "Snapshot a window" }).click();
  await expect(chips().filter({ hasText: /^snapshot-/ })).toHaveAttribute("data-status", "ready");
  await shot("snapshot-chip-dark");

  // A message of attachments alone.
  await composer(page, "Kivo").press("Enter");
  await expect(chips()).toHaveCount(0);
  await expect(chatLog(page, "Kivo")).toContainText(
    /You sent 1 attachment: snapshot-[\d-]+\.png \(image, \d+ KB\)\./,
  );
});

test("a model that can't see images says so in the chat", async () => {
  await input().setInputFiles([
    { name: "chart.png", mimeType: "image/png", buffer: png(120, 80, [60, 140, 90]) },
  ]);
  await expect(chips()).toHaveCount(1);
  await expect(chips().first()).toHaveAttribute("data-status", "ready");
  const box = composer(page, "Kivo");
  await box.fill("/mock noimages");
  await box.press("Enter");
  const log = chatLog(page, "Kivo");
  await expect(log).toContainText("This model can't see images, so I sent the file path only.");
  await expect(log).toContainText(/I got 1 attachment: chart\.png \(image, \d+ K?B\)\./);
});

test("screenshots in light and dark at 1440, 1000, and 390", async () => {
  await input().setInputFiles([
    { name: "draft.png", mimeType: "image/png", buffer: png(160, 100, [120, 80, 170]) },
    {
      name: "report-with-a-long-name-2026.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.7"),
    },
  ]);
  await expect(chips()).toHaveCount(2);
  await chatLog(page, "Kivo").getByTestId("message-attachments").first().scrollIntoViewIfNeeded();
  for (const width of [1440, 1000, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.waitForTimeout(250);
    await shot(`chat-${width}-dark`);
  }
  await setScheme("Light");
  for (const width of [1440, 1000, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await page.waitForTimeout(250);
    await shot(`chat-${width}-light`);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByRole("button", { name: "Snapshot a window" }).click();
  await expect(chips()).toHaveCount(3);
  await shot("composer-chips-light");
  await chatLog(page, "Kivo").getByRole("button", { name: "Open blue.png larger" }).click();
  await expect(page.getByRole("dialog", { name: "blue.png" })).toBeVisible();
  await shot("image-viewer-light");
  await page.keyboard.press("Escape");
  await setScheme("Dark");
});

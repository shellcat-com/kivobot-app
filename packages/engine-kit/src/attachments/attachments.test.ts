import { afterEach, describe, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TurnAttachment } from "../types";
import {
  attachedLine,
  IMAGES_TOO_LARGE,
  INLINE_IMAGE_LIMITS,
  INLINE_IMAGE_MAX_BYTES,
  imageDimensions,
  LOCAL_IMAGE_LIMITS,
  placeInWorkspace,
  planImages,
  textWithFiles,
} from "./index";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) {
    chmodSync(dir, 0o700);
    rmSync(dir, { recursive: true, force: true });
  }
});
function temp(): string {
  const dir = mkdtempSync(join(tmpdir(), "kivo-attach-"));
  dirs.push(dir);
  return dir;
}

function stored(
  dir: string,
  name: string,
  body: string,
  id = "01KATTACH00000000000000001",
): TurnAttachment {
  const path = join(dir, `${id}-${name}`);
  writeFileSync(path, body);
  return { id, name, kind: "file", mime: "text/plain", bytes: body.length, path };
}

describe("placeInWorkspace", () => {
  test("copies each file into ./attachments under its own name", async () => {
    const data = temp();
    const cwd = temp();
    const placed = await placeInWorkspace(cwd, [stored(data, "notes.pdf", "pdf bytes")]);
    expect(placed.map((p) => p.where)).toEqual(["./attachments/notes.pdf"]);
    expect(readFileSync(join(cwd, "attachments", "notes.pdf"), "utf8")).toBe("pdf bytes");
    expect(attachedLine(placed[0] as (typeof placed)[0])).toBe(
      "Attached: notes.pdf at ./attachments/notes.pdf",
    );
  });

  test("a different file with the same name stays, and the copy gets -2", async () => {
    const data = temp();
    const cwd = temp();
    mkdirSync(join(cwd, "attachments"));
    writeFileSync(join(cwd, "attachments", "notes.pdf"), "the user's own file");
    const placed = await placeInWorkspace(cwd, [stored(data, "notes.pdf", "new bytes")]);
    expect(placed[0]?.where).toBe("./attachments/notes-2.pdf");
    expect(readFileSync(join(cwd, "attachments", "notes.pdf"), "utf8")).toBe("the user's own file");
    expect(readFileSync(join(cwd, "attachments", "notes-2.pdf"), "utf8")).toBe("new bytes");
  });

  test("the same bytes already there are used as they are, and two files with one name get two names", async () => {
    const data = temp();
    const cwd = temp();
    await placeInWorkspace(cwd, [stored(data, "a.txt", "same")]);
    const again = await placeInWorkspace(cwd, [
      stored(data, "a.txt", "same"),
      stored(data, "a.txt", "other", "01KATTACH00000000000000002"),
    ]);
    expect(again.map((p) => p.where)).toEqual(["./attachments/a.txt", "./attachments/a-2.txt"]);
  });

  test("a name with folders or leading dots cannot leave the folder", async () => {
    const data = temp();
    const cwd = temp();
    const placed = await placeInWorkspace(
      cwd,
      [stored(data, "x", "body")].map((a) => ({
        ...a,
        name: "../../.profile",
      })),
    );
    expect(placed[0]?.where).toBe("./attachments/profile");
  });

  test("when the workspace cannot be written, the message names the stored copy", async () => {
    const data = temp();
    const cwd = temp();
    chmodSync(cwd, 0o500);
    const file = stored(data, "notes.pdf", "pdf");
    const placed = await placeInWorkspace(cwd, [file]);
    expect(placed[0]?.where).toBe(file.path);
  });
});

describe("message text", () => {
  test("the text, a blank line, then one line per file; or the lines alone", () => {
    const file = { attachment: { name: "a.txt" } as TurnAttachment, where: "./attachments/a.txt" };
    expect(textWithFiles("hi", [file])).toBe("hi\n\nAttached: a.txt at ./attachments/a.txt");
    expect(textWithFiles("", [file])).toBe("Attached: a.txt at ./attachments/a.txt");
    expect(textWithFiles("hi", [])).toBe("hi");
  });
});

describe("links are never followed (review fix)", () => {
  test("a symlinked ./attachments is refused, and nothing is written where it points", async () => {
    const data = temp();
    const cwd = temp();
    const elsewhere = temp();
    symlinkSync(elsewhere, join(cwd, "attachments"));
    const file = stored(data, "notes.pdf", "pdf");
    const placed = await placeInWorkspace(cwd, [file]);
    expect(placed[0]?.where).toBe(file.path);
    expect(readdirSync(elsewhere)).toEqual([]);
  });

  test("a dangling link at the target name is skipped, and its target is never made", async () => {
    const data = temp();
    const cwd = temp();
    const elsewhere = temp();
    mkdirSync(join(cwd, "attachments"));
    const outside = join(elsewhere, "made-by-kivobot.pdf");
    symlinkSync(outside, join(cwd, "attachments", "notes.pdf"));
    const placed = await placeInWorkspace(cwd, [stored(data, "notes.pdf", "pdf")]);
    expect(placed[0]?.where).toBe("./attachments/notes-2.pdf");
    expect(existsSync(outside)).toBe(false);
    expect(lstatSync(join(cwd, "attachments", "notes.pdf")).isSymbolicLink()).toBe(true);
  });

  test("a link to a file with the same bytes is not reused", async () => {
    const data = temp();
    const cwd = temp();
    const file = stored(data, "a.txt", "same");
    mkdirSync(join(cwd, "attachments"));
    symlinkSync(file.path, join(cwd, "attachments", "a.txt"));
    const placed = await placeInWorkspace(cwd, [file]);
    expect(placed[0]?.where).toBe("./attachments/a-2.txt");
  });

  test("a plain file at ./attachments is refused", async () => {
    const data = temp();
    const cwd = temp();
    writeFileSync(join(cwd, "attachments"), "not a folder");
    const file = stored(data, "a.txt", "x");
    expect((await placeInWorkspace(cwd, [file]))[0]?.where).toBe(file.path);
  });
});

/** A file that starts like a PNG of this size, padded to `bytes`. */
function pngFile(
  dir: string,
  id: string,
  width: number,
  height: number,
  bytes = 64,
): TurnAttachment {
  const buf = Buffer.alloc(Math.max(bytes, 24));
  buf.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13], 0);
  buf.write("IHDR", 12, "ascii");
  buf.writeUInt32BE(width, 16);
  buf.writeUInt32BE(height, 20);
  const path = join(dir, `${id}.png`);
  writeFileSync(path, buf);
  return { id, name: `${id}.png`, kind: "image", mime: "image/png", bytes: buf.length, path };
}

describe("image size limits (review fix)", () => {
  test("Claude's 5 MB of base64 an image is about 3.7 MB raw", async () => {
    const dir = temp();
    expect(INLINE_IMAGE_MAX_BYTES).toBe(3_932_160);
    const fits = pngFile(dir, "fits", 100, 100, INLINE_IMAGE_MAX_BYTES);
    const over = pngFile(dir, "over", 100, 100, INLINE_IMAGE_MAX_BYTES + 1);
    const plan = await planImages([fits, over], INLINE_IMAGE_LIMITS);
    expect(plan.pictures.map((p) => p.attachment.id)).toEqual(["fits"]);
    expect(plan.pictures[0]?.base64?.length).toBe(INLINE_IMAGE_LIMITS.perImage);
    expect(plan.oversize).toEqual([{ attachment: over, reason: "too_large" }]);
  });

  test("past 20 MB of base64 in one message, the rest go as files", async () => {
    const dir = temp();
    const images = Array.from({ length: 7 }, (_, i) =>
      pngFile(dir, `img${i}`, 100, 100, 3_500_000),
    );
    const plan = await planImages(images, INLINE_IMAGE_LIMITS);
    // 3.5 MB raw is 4.67 MB of base64: four fit in 20 MB.
    expect(plan.pictures).toHaveLength(4);
    expect(plan.oversize.map((o) => o.reason)).toEqual(["over_total", "over_total", "over_total"]);
  });

  test("a side over 8,000 px goes as a file", async () => {
    const dir = temp();
    const plan = await planImages([pngFile(dir, "wide", 9000, 100)], INLINE_IMAGE_LIMITS);
    expect(plan.oversize[0]?.reason).toBe("too_wide");
  });

  test("Codex local images: up to 20 MB raw a message, no size per side", async () => {
    const dir = temp();
    const images = [
      pngFile(dir, "a", 9000, 100, 12_000_000),
      pngFile(dir, "b", 100, 100, 9_000_000),
    ];
    const plan = await planImages(images, LOCAL_IMAGE_LIMITS);
    expect(plan.pictures.map((p) => p.attachment.id)).toEqual(["a"]);
    expect(plan.pictures[0]?.base64).toBeNull();
    expect(plan.oversize).toEqual([
      { attachment: images[1] as TurnAttachment, reason: "over_total" },
    ]);
  });

  test("the line for an image that went as a file says why", () => {
    const file = {
      attachment: { name: "big.png" } as TurnAttachment,
      where: "./attachments/big.png",
      reason: "too_large" as const,
    };
    expect(attachedLine(file)).toBe(
      "Attached: big.png at ./attachments/big.png (too large to send as a picture)",
    );
    expect(IMAGES_TOO_LARGE).toContain("too large to send as pictures");
  });
});

describe("imageDimensions", () => {
  test("reads PNG, GIF, WebP, and JPEG headers", () => {
    const png = Buffer.alloc(24);
    png.set([0x89, 0x50, 0x4e, 0x47], 0);
    png.write("IHDR", 12, "ascii");
    png.writeUInt32BE(640, 16);
    png.writeUInt32BE(480, 20);
    expect(imageDimensions(png)).toEqual({ width: 640, height: 480 });

    const gif = Buffer.from("GIF89a\x80\x02\xe0\x01", "latin1");
    expect(imageDimensions(gif)).toEqual({ width: 640, height: 480 });

    const webp = Buffer.alloc(30);
    webp.write("RIFF", 0, "ascii");
    webp.write("WEBPVP8X", 8, "ascii");
    webp.writeUIntLE(639, 24, 3);
    webp.writeUIntLE(479, 27, 3);
    expect(imageDimensions(webp)).toEqual({ width: 640, height: 480 });

    // SOI, an APP0 of 16 bytes, then SOF0 with height 480 and width 640.
    const jpeg = Buffer.from([
      0xff,
      0xd8,
      0xff,
      0xe0,
      0x00,
      0x10,
      ...Array(14).fill(0),
      0xff,
      0xc0,
      0x00,
      0x11,
      0x08,
      0x01,
      0xe0,
      0x02,
      0x80,
      0x03,
      0,
      0,
      0,
      0,
      0,
      0,
    ]);
    expect(imageDimensions(jpeg)).toEqual({ width: 640, height: 480 });

    expect(imageDimensions(Buffer.from("plain text"))).toBeNull();
  });
});

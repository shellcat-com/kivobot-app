import { afterEach, describe, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ATTACHMENT_LIMITS } from "@kivobot/contracts";
import { AttachmentError, AttachmentFiles } from "./files";
import { cleanMime, cleanName, sniffImage } from "./sniff";

const BOT = "01KB0T0000000000000000KIVO";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16]);
const GIF = new TextEncoder().encode("GIF89a....");
const WEBP = new Uint8Array([0x52, 0x49, 0x46, 0x46, 1, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56]);

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
function setup(): { files: AttachmentFiles; dir: string } {
  const dir = mkdtempSync(join(tmpdir(), "kivo-attachments-"));
  dirs.push(dir);
  return { files: new AttachmentFiles(dir), dir };
}

function problemOf(fn: () => unknown): string {
  try {
    fn();
  } catch (error) {
    if (error instanceof AttachmentError) return error.problem;
    throw error;
  }
  return "none";
}

describe("sniffing", () => {
  test("the four image types are told by their first bytes", () => {
    expect(sniffImage(PNG)).toBe("image/png");
    expect(sniffImage(JPEG)).toBe("image/jpeg");
    expect(sniffImage(GIF)).toBe("image/gif");
    expect(sniffImage(WEBP)).toBe("image/webp");
    expect(sniffImage(new TextEncoder().encode("<svg xmlns="))).toBeNull();
    expect(sniffImage(new Uint8Array())).toBeNull();
  });

  test("names lose folders, control characters, and leading dots", () => {
    expect(cleanName("../../etc/passwd", 200)).toBe("passwd");
    expect(cleanName("C:\\Users\\x\\report.pdf", 200)).toBe("report.pdf");
    expect(cleanName(".env", 200)).toBe("env");
    expect(cleanName("a\u0000b\nc.txt", 200)).toBe("abc.txt");
    expect(cleanName("...", 200)).toBe("file");
    expect(cleanName(`${"x".repeat(300)}.pdf`, 200)).toHaveLength(200);
    expect(cleanName(`${"x".repeat(300)}.pdf`, 200).endsWith(".pdf")).toBe(true);
  });

  test("a browser type is kept only when it looks like one", () => {
    expect(cleanMime("application/pdf")).toBe("application/pdf");
    expect(cleanMime("text/plain; charset=utf-8")).toBe("text/plain");
    expect(cleanMime("")).toBe("application/octet-stream");
    expect(cleanMime("text/html\r\nx-evil: 1")).toBe("application/octet-stream");
  });
});

describe("AttachmentFiles", () => {
  test("an image is stored under its id with the extension of its real type", () => {
    const { files, dir } = setup();
    const a = files.save({
      botId: BOT,
      name: "shot.jpeg",
      mime: "application/octet-stream",
      data: PNG,
    });
    expect(a).toMatchObject({ name: "shot.jpeg", kind: "image", mime: "image/png", bytes: 12 });
    expect(a.path).toBe(`attachments/${BOT}/${a.id}.png`);
    expect(readFileSync(join(dir, a.path))).toEqual(Buffer.from(PNG));
    expect(files.get(BOT, a.id)?.sent).toBe(false);
  });

  test("any other file is kept as a file with its own extension", () => {
    const { files } = setup();
    const a = files.save({
      botId: BOT,
      name: "notes.PDF",
      mime: "application/pdf",
      data: new TextEncoder().encode("%PDF-1.7"),
    });
    expect(a).toMatchObject({ kind: "file", mime: "application/pdf" });
    expect(a.path.endsWith(".pdf")).toBe(true);
    // An image type outside the four is a file too.
    const heic = files.save({
      botId: BOT,
      name: "a.heic",
      mime: "image/heic",
      data: JPEG.slice(3),
    });
    expect(heic.kind).toBe("file");
  });

  test("a file that says it is a PNG but is not is refused as the wrong type", () => {
    const { files } = setup();
    const data = new TextEncoder().encode("<html>not a picture</html>");
    expect(
      problemOf(() => files.save({ botId: BOT, name: "x.png", mime: "image/png", data })),
    ).toBe("wrong_type");
  });

  test("a file over 20 MB is refused", () => {
    const { files } = setup();
    const data = new Uint8Array(ATTACHMENT_LIMITS.fileBytes + 1);
    expect(problemOf(() => files.save({ botId: BOT, name: "big.bin", mime: null, data }))).toBe(
      "too_big",
    );
  });

  test("only ids reach a path: a bad bot id, a bad id, or another bot's id is not found", () => {
    const { files } = setup();
    const a = files.save({ botId: BOT, name: "a.png", mime: "image/png", data: PNG });
    expect(problemOf(() => files.folder("../../etc"))).toBe("not_found");
    expect(problemOf(() => files.save({ botId: "..", name: "a", mime: null, data: PNG }))).toBe(
      "not_found",
    );
    expect(files.get(BOT, "../../secret")).toBeNull();
    expect(files.get(BOT, `${a.id}.json`)).toBeNull();
    expect(files.get("01KB0T000000000000RESEARCH", a.id)).toBeNull();
    expect(problemOf(() => files.resolve("01KB0T000000000000RESEARCH", [a.id]))).toBe("not_found");
    expect(problemOf(() => files.resolve(BOT, [a.id, a.id]))).toBe("not_found");
    expect(problemOf(() => files.fullPath({ ...a, path: `attachments/${BOT}/../../../x` }))).toBe(
      "not_found",
    );
  });

  test("a meta file that points outside its bot's folder is ignored", () => {
    const { files, dir } = setup();
    const a = files.save({ botId: BOT, name: "a.png", mime: "image/png", data: PNG });
    const metaFile = join(dir, "attachments", BOT, `${a.id}.json`);
    const meta = JSON.parse(readFileSync(metaFile, "utf8"));
    meta.attachment.path = `attachments/OTHERBOT/${a.id}.png`;
    writeFileSync(metaFile, JSON.stringify(meta));
    expect(files.get(BOT, a.id)).toBeNull();
  });

  test("more than ten for one message are refused", () => {
    const { files } = setup();
    const ids = Array.from(
      { length: 11 },
      () => files.save({ botId: BOT, name: "a.png", mime: null, data: PNG }).id,
    );
    expect(problemOf(() => files.resolve(BOT, ids))).toBe("too_many");
    expect(files.resolve(BOT, ids.slice(0, 10))).toHaveLength(10);
  });

  test("an unsent upload can be removed; a sent one stays", () => {
    const { files, dir } = setup();
    const a = files.save({ botId: BOT, name: "a.png", mime: null, data: PNG });
    const b = files.save({ botId: BOT, name: "b.png", mime: null, data: PNG });
    files.remove(BOT, a.id);
    expect(existsSync(join(dir, a.path))).toBe(false);
    expect(files.get(BOT, a.id)).toBeNull();
    files.markSent(BOT, [b.id]);
    expect(problemOf(() => files.remove(BOT, b.id))).toBe("sent");
    expect(existsSync(join(dir, b.path))).toBe(true);
  });

  test("adopt records a picture another program wrote, and drops anything else", () => {
    const { files } = setup();
    const good = files.reserve(BOT, ".png");
    writeFileSync(good.file, PNG);
    expect(files.adopt(BOT, good, "snapshot.png")).toMatchObject({
      kind: "image",
      name: "snapshot.png",
    });
    const none = files.reserve(BOT, ".png");
    expect(files.adopt(BOT, none, "snapshot.png")).toBeNull();
    const junk = files.reserve(BOT, ".png");
    writeFileSync(junk.file, "not a png");
    expect(files.adopt(BOT, junk, "snapshot.png")).toBeNull();
    expect(existsSync(junk.file)).toBe(false);
  });
});

describe("review fixes", () => {
  test("a stored copy or a meta file that is a link is treated as missing", () => {
    const { files, dir } = setup();
    const outside = join(dir, "outside.png");
    writeFileSync(outside, PNG);
    const a = files.save({ botId: BOT, name: "a.png", mime: null, data: PNG });
    const copy = join(dir, a.path);
    rmSync(copy);
    symlinkSync(outside, copy);
    expect(files.get(BOT, a.id)).toBeNull();

    const b = files.save({ botId: BOT, name: "b.png", mime: null, data: PNG });
    const meta = join(dir, "attachments", BOT, `${b.id}.json`);
    renameSync(meta, join(dir, "meta.json"));
    symlinkSync(join(dir, "meta.json"), meta);
    expect(files.get(BOT, b.id)).toBeNull();
  });

  test("a bot folder that is a link is treated as missing", () => {
    const { files, dir } = setup();
    const real = join(dir, "elsewhere");
    mkdirSync(real);
    mkdirSync(join(dir, "attachments"), { recursive: true });
    symlinkSync(real, join(dir, "attachments", BOT));
    expect(files.get(BOT, "01KATTACH00000000000000001")).toBeNull();
  });

  test("adopt drops a file over 20 MB without reading it, and a link", () => {
    const { files, dir } = setup();
    const big = files.reserve(BOT, ".png");
    writeFileSync(big.file, Buffer.alloc(ATTACHMENT_LIMITS.fileBytes + 1));
    expect(files.adopt(BOT, big, "big.png")).toBeNull();
    expect(existsSync(big.file)).toBe(false);
    const outside = join(dir, "outside.png");
    writeFileSync(outside, PNG);
    const link = files.reserve(BOT, ".png");
    symlinkSync(outside, link.file);
    expect(files.adopt(BOT, link, "link.png")).toBeNull();
    expect(existsSync(outside)).toBe(true);
  });

  test("the sweep removes unsent uploads older than a day and the folders of deleted bots", () => {
    let now = Date.now();
    const dir = mkdtempSync(join(tmpdir(), "kivo-sweep-"));
    dirs.push(dir);
    const files = new AttachmentFiles(dir, () => now);
    const old = files.save({ botId: BOT, name: "old.png", mime: null, data: PNG });
    const sent = files.save({ botId: BOT, name: "sent.png", mime: null, data: PNG });
    files.markSent(BOT, [sent.id]);
    const fresh = files.save({ botId: BOT, name: "fresh.png", mime: null, data: PNG });
    files.save({ botId: "01KB0T000000000000000GONE1", name: "x.png", mime: null, data: PNG });
    const twoDaysAgo = (Date.now() - 2 * 24 * 60 * 60 * 1000) / 1000;
    for (const a of [old, sent]) {
      utimesSync(join(dir, a.path), twoDaysAgo, twoDaysAgo);
      utimesSync(join(dir, "attachments", BOT, `${a.id}.json`), twoDaysAgo, twoDaysAgo);
    }
    now = Date.now();
    const swept = files.sweep((botId) => botId === BOT);
    expect(swept).toEqual({ uploads: 1, folders: 1 });
    expect(files.get(BOT, old.id)).toBeNull();
    expect(existsSync(join(dir, old.path))).toBe(false);
    expect(files.get(BOT, sent.id)?.sent).toBe(true);
    expect(files.get(BOT, fresh.id)).not.toBeNull();
    expect(existsSync(join(dir, "attachments", "01KB0T000000000000000GONE1"))).toBe(false);
  });

  test("removeBot removes the folder, and only unlinks a folder that is a link", () => {
    const { files, dir } = setup();
    files.save({ botId: BOT, name: "a.png", mime: null, data: PNG });
    files.removeBot(BOT);
    expect(existsSync(join(dir, "attachments", BOT))).toBe(false);
    const real = join(dir, "keep");
    mkdirSync(real);
    writeFileSync(join(real, "precious.txt"), "x");
    symlinkSync(real, join(dir, "attachments", BOT));
    files.removeBot(BOT);
    expect(existsSync(join(real, "precious.txt"))).toBe(true);
  });

  test("names lose bidi and C1 control characters", () => {
    expect(cleanName("photo\u202Egnp.exe", 200)).toBe("photognp.exe");
    expect(cleanName("a\u0085b\u200Fc\u2066.txt", 200)).toBe("abc.txt");
  });
});

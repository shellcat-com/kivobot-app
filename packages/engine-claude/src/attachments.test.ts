import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TurnAttachment } from "@kivobot/engine-kit";
import { IMAGES_TOO_LARGE, INLINE_IMAGE_MAX_BYTES } from "@kivobot/engine-kit/attachments";
import { claudeUserMessage } from "./attachments";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "kivo-claude-attach-"));
  dirs.push(dir);
  return dir;
};
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9]);

function image(dir: string, bytes = PNG.length): TurnAttachment {
  const path = join(dir, "01KATTACH00000000000000001.png");
  const body = Buffer.alloc(bytes);
  body.set(PNG, 0);
  writeFileSync(path, body);
  return {
    id: "01KATTACH00000000000000001",
    name: "screen.png",
    kind: "image",
    mime: "image/png",
    bytes,
    path,
  };
}
function file(dir: string): TurnAttachment {
  const path = join(dir, "01KATTACH00000000000000002.pdf");
  writeFileSync(path, "%PDF-1.7");
  return {
    id: "01KATTACH00000000000000002",
    name: "notes.pdf",
    kind: "file",
    mime: "application/pdf",
    bytes: 8,
    path,
  };
}

describe("Claude Code user message with attachments", () => {
  test("no attachments: the message is as before", async () => {
    const { message, notice } = await claudeUserMessage({ context: "", text: "hi" }, temp());
    expect(message.message.content).toBe("hi");
    expect(notice).toBeNull();
  });

  test("an image goes as an image block, a file is copied and named", async () => {
    const data = temp();
    const cwd = temp();
    const { message, notice } = await claudeUserMessage(
      { context: "<ctx/>", text: "what is this?", attachments: [image(data), file(data)] },
      cwd,
    );
    expect(message.message.content).toEqual([
      { type: "text", text: "<ctx/>" },
      { type: "text", text: "Attached image: screen.png" },
      {
        type: "image",
        source: { type: "base64", media_type: "image/png", data: PNG.toString("base64") },
      },
      {
        type: "text",
        text: "what is this?\n\nAttached: notes.pdf at ./attachments/notes.pdf",
      },
    ]);
    expect(readFileSync(join(cwd, "attachments", "notes.pdf"), "utf8")).toBe("%PDF-1.7");
    expect(notice).toBeNull();
  });

  test("an image with no text sends no empty text block", async () => {
    const { message } = await claudeUserMessage(
      { context: "", text: "", attachments: [image(temp())] },
      temp(),
    );
    const content = message.message.content as Array<{ type: string; text?: string }>;
    expect(content.map((b) => b.type)).toEqual(["text", "image"]);
    expect(content.every((b) => b.type !== "text" || (b.text ?? "").length > 0)).toBe(true);
  });

  test("an image too large for the API goes as a file", async () => {
    const cwd = temp();
    const { message, notice } = await claudeUserMessage(
      { context: "", text: "look", attachments: [image(temp(), INLINE_IMAGE_MAX_BYTES + 1)] },
      cwd,
    );
    expect(message.message.content).toEqual([
      {
        type: "text",
        text: "look\n\nAttached: screen.png at ./attachments/screen.png (too large to send as a picture)",
      },
    ]);
    expect(notice).toBe(IMAGES_TOO_LARGE);
  });
});

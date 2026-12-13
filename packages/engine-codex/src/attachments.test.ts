import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TurnAttachment } from "@kivobot/engine-kit";
import { codexTurnInput } from "./attachments";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "kivo-codex-attach-"));
  dirs.push(dir);
  return dir;
};

describe("Codex turn input with attachments", () => {
  test("no attachments: the context and the text, as before", async () => {
    expect((await codexTurnInput({ context: "<ctx/>", text: "hi" }, temp())).items).toEqual([
      { type: "text", text: "<ctx/>", text_elements: [] },
      { type: "text", text: "hi", text_elements: [] },
    ]);
  });

  test("an image is a localImage on the stored copy, a file is copied and named", async () => {
    const data = temp();
    const cwd = temp();
    const imagePath = join(data, "01KATTACH00000000000000001.png");
    const filePath = join(data, "01KATTACH00000000000000002.csv");
    writeFileSync(imagePath, "png");
    writeFileSync(filePath, "a,b\n1,2\n");
    const attachments: TurnAttachment[] = [
      {
        id: "01KATTACH00000000000000001",
        name: "screen.png",
        kind: "image",
        mime: "image/png",
        bytes: 3,
        path: imagePath,
      },
      {
        id: "01KATTACH00000000000000002",
        name: "data.csv",
        kind: "file",
        mime: "text/csv",
        bytes: 8,
        path: filePath,
      },
    ];
    expect((await codexTurnInput({ context: "", text: "sum it", attachments }, cwd)).items).toEqual(
      [
        { type: "localImage", path: imagePath },
        {
          type: "text",
          text: "sum it\n\nAttached: data.csv at ./attachments/data.csv",
          text_elements: [],
        },
      ],
    );
    expect(existsSync(join(cwd, "attachments", "data.csv"))).toBe(true);
    // The image is read from the data folder, not copied.
    expect(existsSync(join(cwd, "attachments", "screen.png"))).toBe(false);
  });

  test("an image with no text sends the image alone", async () => {
    const data = temp();
    const path = join(data, "x.png");
    writeFileSync(path, "png");
    const input = await codexTurnInput(
      {
        context: "",
        text: "",
        attachments: [
          {
            id: "01KATTACH00000000000000001",
            name: "x.png",
            kind: "image",
            mime: "image/png",
            bytes: 3,
            path,
          },
        ],
      },
      temp(),
    );
    expect(input.items).toEqual([{ type: "localImage", path }]);
    expect(input.notice).toBeNull();
  });
});

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { Attachment } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { bot, context, seed } from "../chat/testing/fixtures";
import { AttachmentNotices } from "./AttachmentNotices";
import { AttachmentTray } from "./AttachmentTray";
import { attachmentUrl, displayName, sizeLabel } from "./api";
import { MessageAttachments } from "./MessageAttachments";
import { addFiles, clearSent, draftOf, removeDraft, useAttachments } from "./store";
import { UserMessageWithAttachments } from "./UserMessageWithAttachments";
import { filesOfDrop, guardWindowDrops } from "./useDropAndPaste";

const html = (node: React.ReactNode) => renderToStaticMarkup(node as React.ReactElement);
const image = examples.attachment;
const file = examples.fileAttachment;

/** Sets state for a static render: zustand reads the initial state on that path. */
function state(patch: Partial<ReturnType<typeof useAttachments.getState>>): void {
  useAttachments.setState(patch);
  Object.assign(useAttachments.getInitialState(), patch);
}

const realFetch = globalThis.fetch;
let requests: Array<{ url: string; method: string }> = [];
/** The daemon's answer to each upload, by file name. */
let answers: Record<string, { status: number; body: unknown }> = {};

beforeEach(() => {
  seed({});
  state({
    drafts: {},
    problems: {},
    capturing: {},
    needsPermission: {},
    pickRequests: {},
    announcements: {},
  });
  requests = [];
  answers = {};
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    requests.push({ url, method });
    if (url === "/attachments/upload") {
      const form = init?.body as FormData;
      const name = (form.get("file") as File).name;
      const answer = answers[name] ?? {
        status: 200,
        body: { ok: true, attachment: { ...file, name } },
      };
      return new Response(JSON.stringify(answer.body), { status: answer.status });
    }
    return new Response(JSON.stringify({ ok: true }));
  }) as typeof fetch;
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

async function settle(): Promise<void> {
  for (let i = 0; i < 10; i++) await new Promise((r) => setTimeout(r, 0));
}

describe("sizes and addresses", () => {
  test("a size is written in B, KB, or MB", () => {
    expect(sizeLabel(512)).toBe("512 B");
    expect(sizeLabel(48_213)).toBe("47 KB");
    expect(sizeLabel(2.4 * 1024 * 1024)).toBe("2.4 MB");
    expect(sizeLabel(18 * 1024 * 1024)).toBe("18 MB");
  });

  test("an attachment's address names the bot and the id only", () => {
    expect(attachmentUrl(bot.id, image.id)).toBe(`/attachments/${bot.id}/${image.id}`);
    expect(attachmentUrl(bot.id, image.id, true)).toBe(
      `/attachments/${bot.id}/${image.id}?download=1`,
    );
  });
});

describe("the draft", () => {
  test("a file uploads at once and becomes a ready chip", async () => {
    addFiles(bot.id, [new File(["a,b"], "data.csv", { type: "text/csv" })]);
    expect(draftOf(bot.id)[0]?.status).toBe("uploading");
    await settle();
    expect(draftOf(bot.id)[0]).toMatchObject({ status: "ready", name: "data.csv" });
    expect(requests).toEqual([{ url: "/attachments/upload", method: "POST" }]);
  });

  test("a file over 20 MB is refused before it uploads, in words", async () => {
    const big = new File([new Uint8Array(20 * 1024 * 1024 + 1)], "movie.mov");
    addFiles(bot.id, [big]);
    await settle();
    expect(draftOf(bot.id)).toHaveLength(0);
    expect(requests).toHaveLength(0);
    expect(useAttachments.getState().problems[bot.id]).toEqual([
      "movie.mov is larger than 20 MB. Attach a smaller file.",
    ]);
  });

  test("past ten, the rest are left out and the user is told how many", async () => {
    const files = Array.from({ length: 12 }, (_, i) => new File(["x"], `f${i}.txt`));
    addFiles(bot.id, files);
    await settle();
    expect(draftOf(bot.id)).toHaveLength(10);
    expect(useAttachments.getState().problems[bot.id]).toEqual([
      "A message can carry 10 attachments. 2 were left out.",
    ]);
  });

  test("a folder and a fake picture are refused in words", async () => {
    answers["x.png"] = {
      status: 400,
      body: { ok: false, problem: "wrong_type", message: "not an image" },
    };
    addFiles(bot.id, [new File(["text"], "x.png", { type: "image/png" })], ["Photos"]);
    await settle();
    expect(draftOf(bot.id)).toHaveLength(0);
    expect(useAttachments.getState().problems[bot.id]).toEqual([
      "Photos is a folder. Attach the files inside it instead.",
      "x.png says it is a picture, but it is not a PNG, JPEG, GIF, or WebP. Attach it as a file, or save it as one of those.",
    ]);
  });

  test("removing a chip deletes its upload; a sent one leaves the draft and stays on disk", async () => {
    addFiles(bot.id, [new File(["1"], "one.txt"), new File(["2"], "two.txt")]);
    await settle();
    const [one, two] = draftOf(bot.id);
    removeDraft(bot.id, one?.key ?? "");
    await settle();
    expect(requests.at(-1)).toEqual({
      url: `/attachments/${bot.id}/${one?.attachment?.id}`,
      method: "DELETE",
    });
    const before = requests.length;
    clearSent(bot.id, [two?.attachment?.id ?? ""]);
    expect(draftOf(bot.id)).toHaveLength(0);
    expect(requests).toHaveLength(before);
  });
});

describe("drop", () => {
  test("a folder in a drop is named, its files are not read", () => {
    const pdf = new File(["%PDF"], "notes.pdf");
    const data = {
      items: [
        {
          kind: "file",
          getAsFile: () => pdf,
          webkitGetAsEntry: () => ({ isDirectory: false, name: "notes.pdf" }),
        },
        {
          kind: "file",
          getAsFile: () => null,
          webkitGetAsEntry: () => ({ isDirectory: true, name: "Photos" }),
        },
        { kind: "string", getAsFile: () => null },
      ],
      files: [],
    } as unknown as DataTransfer;
    expect(filesOfDrop(data)).toEqual({ files: [pdf], folders: ["Photos"] });
  });
});

describe("rendering", () => {
  test("the tray shows a thumbnail, the name and size, and Remove", () => {
    state({
      drafts: {
        [bot.id]: [
          {
            key: "a1",
            name: "screen.png",
            bytes: 48_213,
            kind: "image",
            status: "ready",
            attachment: image,
            previewUrl: "/attachments/x/y",
          },
          {
            key: "a2",
            name: "notes.pdf",
            bytes: 900,
            kind: "file",
            status: "uploading",
            attachment: null,
            previewUrl: null,
          },
        ],
      },
    });
    const out = html(<AttachmentTray botId={bot.id} />);
    expect(out).toContain('src="/attachments/x/y"');
    expect(out).toContain("screen.png");
    expect(out).toContain("47 KB");
    expect(out).toContain("Attaching");
    expect(out).toContain('aria-label="Remove notes.pdf"');
  });

  test("the Screen Recording notice says what to do and offers the settings page", () => {
    state({ needsPermission: { [bot.id]: true } });
    const out = html(<AttachmentNotices botId={bot.id} />);
    expect(out).toContain("KivoBot can&#x27;t see your windows yet");
    expect(out).toContain("Screen Recording");
    expect(out).toContain("Open System Settings");
  });

  test("a sent message shows pictures as thumbnails and files as rows", () => {
    const out = html(<MessageAttachments botId={bot.id} attachments={[image, file]} />);
    expect(out).toContain(`src="/attachments/${bot.id}/${image.id}"`);
    expect(out).toContain('aria-label="Open screen.png larger"');
    expect(out).toContain('alt="Picture you attached: screen.png"');
    expect(out).toContain("notes.pdf");
    expect(out).toContain(`href="/attachments/${bot.id}/${file.id}?download=1"`);
    expect(out).toContain('aria-label="Download notes.pdf"');
  });

  test("a message with attachments and no text has no empty bubble", () => {
    const item = {
      ...examples.items.user_message,
      botId: bot.id,
      text: "",
      attachments: [image] as Attachment[],
    };
    const out = html(<UserMessageWithAttachments item={item} context={context} />);
    expect(out).toContain('data-testid="message-attachments"');
    expect(out).not.toContain("rounded-card bg-surface-3 px-3 py-2");
  });

  test("a message with no attachments draws as before", () => {
    const item = { ...examples.items.user_message, botId: bot.id };
    const out = html(<UserMessageWithAttachments item={item} context={context} />);
    expect(out).toContain('data-testid="user-message"');
    expect(out).not.toContain("message-attachments");
  });
});

describe("review fixes", () => {
  test("shown names lose bidi marks and control characters", () => {
    expect(displayName("photo\u202Egnp.exe")).toBe("photognp.exe");
    expect(displayName("a\u0085b\u2066c\u0007.txt")).toBe("abc.txt");
    expect(displayName("\u202E")).toBe("file");
  });

  test("a file that becomes attached is announced politely", async () => {
    addFiles(bot.id, [new File(["a"], "a.txt")]);
    expect(html(<AttachmentTray botId={bot.id} />)).toContain('aria-live="polite"');
    await settle();
    expect(useAttachments.getState().announcements[bot.id]).toBe("a.txt is attached");
  });

  test("a file dropped outside the chat never opens in the tab", () => {
    const listeners: Record<string, (e: DragEvent) => void> = {};
    const target = {
      addEventListener: (type: string, fn: (e: DragEvent) => void) => {
        listeners[type] = fn;
      },
    } as unknown as Window;
    guardWindowDrops(target);
    let prevented = 0;
    const event = (types: string[]) =>
      ({
        dataTransfer: { types },
        defaultPrevented: false,
        preventDefault: () => {
          prevented++;
        },
      }) as unknown as DragEvent;
    listeners.dragover?.(event(["Files"]));
    listeners.drop?.(event(["Files"]));
    listeners.drop?.(event(["text/plain"]));
    expect(prevented).toBe(2);
  });
});

// Read mail's script, run here against a fake Mail. The fake runner runs the real script text
// in place of osascript, so these tests check how a message's text is found: Mail's content,
// else the raw message's parts, decoded and with HTML turned into text.

import { describe, expect, test } from "bun:test";
import { mail } from "./apps";
import { MacAppProvider, scriptSource } from "./provider";
import type { ScriptRequest } from "./runner";
import { fakeRunner, printed } from "./testing";

interface FakeMessage {
  content: string;
  source: string;
}

function scriptingMail(message: FakeMessage) {
  const msg = {
    content: () => message.content,
    source: () => message.source,
    subject: () => "Hello",
    sender: () => "Ada <ada@example.com>",
    toRecipients: { address: () => ["me@example.com"] },
    ccRecipients: { address: () => [] },
    dateReceived: () => new Date(2026, 10, 20, 9, 0, 0),
  };
  const mailbox = { messages: { whose: () => [msg] } };
  const account = { mailboxes: { whose: () => [mailbox] } };
  return {
    // Only "Work" is an account. "On My Mac" is Mail's own mailboxes.
    accounts: { whose: ({ name }: { name: string }) => (name === "Work" ? [account] : []) },
    mailboxes: { whose: () => [mailbox] },
  };
}

function runScript(message: FakeMessage, request: ScriptRequest) {
  const app = scriptingMail(message);
  const run = new Function("Application", `${request.source}\nreturn run();`);
  return printed(JSON.parse(run(() => app) as string));
}

async function read(message: FakeMessage, account = "Work") {
  const runner = fakeRunner((request) => runScript(message, request));
  const provider = new MacAppProvider(mail, { runner, platform: "darwin", appExists: () => true });
  const result = await provider.callTool("read_mail", { id: 7, account, mailbox: "INBOX" });
  expect(result.isError).toBe(false);
  return result.structuredContent as { text: string; truncated: boolean; note: string | null };
}

const HEADERS = "From: Ada <ada@example.com>\r\nSubject: Hello\r\nMIME-Version: 1.0\r\n";

function multipart(type: string, boundary: string, parts: string[], headers = HEADERS): string {
  return [
    `${headers}Content-Type: ${type}; boundary="${boundary}"\r\n\r\nThis is a MIME message.\r\n`,
    ...parts.map((p) => `--${boundary}\r\n${p}\r\n`),
    `--${boundary}--\r\n`,
  ].join("");
}

const wrap = (s: string) => (s.match(/.{1,76}/g) ?? []).join("\r\n");
const b64 = (s: string) => wrap(Buffer.from(s, "utf8").toString("base64"));
const b64Bytes = (bytes: number[]) => wrap(Buffer.from(bytes).toString("base64"));

/** A single-part message. */
function single(type: string, encoding: string, body: string): string {
  return `${HEADERS}Content-Type: ${type}\r\nContent-Transfer-Encoding: ${encoding}\r\n\r\n${body}\r\n`;
}

describe("read_mail: where the text comes from", () => {
  test("uses Mail's content when it has text", async () => {
    const found = await read({ content: "Plain body.", source: "" });
    expect(found).toMatchObject({ text: "Plain body.", truncated: false, note: null });
  });

  test("a message Mail holds only the headers of comes back empty, with a note", async () => {
    const found = await read({ content: "", source: `${HEADERS}Content-Type: text/plain\r\n\r\n` });
    expect(found.text).toBe("");
    expect(found.note).toBe(
      "Mail has not downloaded this message's text, only its subject and sender. Opening the message in Mail downloads it.",
    );
    expect((await read({ content: "", source: "" })).note).toBe(found.note);
  });

  test("a message whose one text part is blank says so", async () => {
    // A body that is blank in the raw message looks like one Mail has not downloaded, so
    // these bodies are blank only once decoded.
    for (const source of [
      single("text/html", "7bit", "<div><br></div>&nbsp;"),
      single("text/plain", "base64", b64("   \n ")),
    ]) {
      const found = await read({ content: "", source });
      expect(found).toMatchObject({ text: "", note: "This message's text is empty." });
    }
  });

  test("a message with only attachments says so", async () => {
    const source = multipart("multipart/mixed", "m", [
      `Content-Type: image/png\r\nContent-Disposition: attachment\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64("PNG")}`,
      "Content-Type: text/plain\r\n\r\n",
    ]);
    const found = await read({ content: "￼\n", source });
    expect(found).toMatchObject({ text: "", note: "This message has no text, only attachments." });
  });

  test("reads a mailbox under On My Mac", async () => {
    const found = await read({ content: "Local.", source: "" }, "On My Mac");
    expect(found.text).toBe("Local.");
  });

  test("text from the raw message is cut at 50,000 characters, as Mail's content is", async () => {
    const found = await read({
      content: "",
      source: single("text/plain", "8bit", "x".repeat(60_000)),
    });
    expect(found.text).toHaveLength(50_000);
    expect(found.truncated).toBe(true);
  });
});

describe("read_mail: which part (item 6)", () => {
  test("in multipart/alternative the plain text part wins over HTML", async () => {
    const source = multipart("multipart/alternative", "b1", [
      "Content-Type: text/html; charset=utf-8\r\n\r\n<p>HTML version</p>",
      'Content-Type: text/plain; charset="utf-8"\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\nCaf=C3=A9 at nine =E2=80=94 na=C3=AFve =\r\nplan.',
    ]);
    const found = await read({ content: "", source });
    expect(found).toMatchObject({ text: "Café at nine — naïve plan.", note: null });
  });

  test("in multipart/mixed the first part with text wins, even when it is HTML", async () => {
    const source = multipart("multipart/mixed", "m", [
      "Content-Type: text/html; charset=utf-8\r\n\r\n<p>First, in HTML</p>",
      "Content-Type: text/plain; charset=utf-8\r\n\r\nSecond, plain",
    ]);
    expect((await read({ content: "", source })).text).toBe("First, in HTML");
  });

  test("a part that names a file is skipped, even without Content-Disposition", async () => {
    const source = multipart("multipart/mixed", "m", [
      'Content-Type: text/plain; name="notes.txt"\r\n\r\nThe attached file.',
      "Content-Type: text/plain; charset=utf-8\r\n\r\nThe body.",
    ]);
    expect((await read({ content: "", source })).text).toBe("The body.");
  });

  test("nested parts, with the attachment skipped", async () => {
    const source = multipart("multipart/mixed", "outer", [
      multipart(
        "multipart/related",
        "inner",
        ["Content-Type: text/html; charset=us-ascii\r\n\r\n<div>See the file.</div>"],
        "",
      ),
      `Content-Type: application/pdf; name="a.pdf"\r\nContent-Disposition: attachment; filename="a.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64("PDF-BYTES")}`,
    ]);
    expect((await read({ content: "￼\n", source })).text).toBe("See the file.");
  });

  test("a boundary counts only at the start of a line", async () => {
    const source = multipart("multipart/mixed", "b1", [
      "Content-Type: text/plain\r\n\r\nKeep --b1 in the middle of a line.\r\n--b1x is not it either.",
    ]);
    expect((await read({ content: "", source })).text).toBe(
      "Keep --b1 in the middle of a line.\n--b1x is not it either.",
    );
  });

  test("a part with no headers is plain text", async () => {
    const source = multipart("multipart/mixed", "b1", ["\r\nNo headers here."]);
    expect((await read({ content: "", source })).text).toBe("No headers here.");
  });
});

describe("read_mail: decoding (items 3, 4, 5)", () => {
  test("bad UTF-8 becomes U+FFFD instead of failing the read", async () => {
    // F5 can never start UTF-8; C0 AF is an overlong "/"; ED A0 80 is a surrogate; F4 90 80 80
    // is above U+10FFFF; a lone E2 82 is cut short.
    const bytes = [
      0x41, 0xf5, 0x80, 0x80, 0x80, 0x42, 0xc0, 0xaf, 0x43, 0xed, 0xa0, 0x80, 0x44, 0xf4, 0x90,
      0x80, 0x80, 0x45, 0xe2, 0x82,
    ];
    const found = await read({
      content: "",
      source: single("text/plain; charset=utf-8", "base64", b64Bytes(bytes)),
    });
    expect(found.text).not.toContain("A\u{10ffff}");
    expect(found.text.startsWith("A")).toBe(true);
    expect([...found.text].filter((c) => /[A-E]/.test(c)).join("")).toBe("ABCDE");
    expect(found.text).toContain("�");
  });

  test("a body Mail already decoded is used as it is", async () => {
    // A character above U+00FF proves it.
    const wide = await read({
      content: "",
      source: single("text/plain; charset=utf-8", "8bit", "日本 café"),
    });
    expect(wide.text).toBe("日本 café");
    // "é" as one character is not valid UTF-8 as bytes, so it is kept, not turned into U+FFFD.
    const narrow = await read({
      content: "",
      source: single("text/plain; charset=utf-8", "8bit", "café"),
    });
    expect(narrow.text).toBe("café");
    // Raw UTF-8 bytes, each as one character, are still decoded.
    const bytes = await read({
      content: "",
      source: single("text/plain; charset=utf-8", "8bit", "cafÃ©"),
    });
    expect(bytes.text).toBe("café");
  });

  test("Windows-1252 maps 0x80 to 0x9F to the right characters", async () => {
    const found = await read({
      content: "",
      source: single(
        "text/plain; charset=windows-1252",
        "quoted-printable",
        "=80 =93quoted=94 it=92s=85 =96 =97",
      ),
    });
    expect(found.text).toBe("€ “quoted” it’s… – —");
  });

  test("a Latin-1 part is read as Latin-1", async () => {
    const found = await read({
      content: "",
      source: single("text/plain; charset=iso-8859-1", "quoted-printable", "D=E9j=E0 vu"),
    });
    expect(found.text).toBe("Déjà vu");
  });

  test("another character set without macOS's help says it could not be decoded", async () => {
    const found = await read({
      content: "",
      source: single("text/plain; charset=iso-2022-jp", "7bit", "Hello"),
    });
    expect(found.text).toBe("Hello");
    expect(found.note).toBe(
      "This message uses the character set iso-2022-jp, which KivoBot could not decode, so some characters may be wrong.",
    );
  });

  test.skipIf(process.platform !== "darwin")(
    "in osascript, other character sets are decoded by macOS",
    () => {
      // Runs the script's own functions in osascript. It talks to no app.
      const source = `${scriptSource("mail/read_mail.js", {})}
function run() {
  const seen = {};
  return JSON.stringify({
    latin2: decodeCharset([0xa3, 0xb9], "iso-8859-2", seen, false),
    sjis: decodeCharset([0x82, 0xa0], "shift_jis", seen, false),
    note: seen.charsetNote || null,
    unknown: (function () { const s = {}; decodeCharset([0x41], "x-no-such-set", s, false); return s.charsetNote; })(),
  });
}`;
      const out = Bun.spawnSync(["/usr/bin/osascript", "-l", "JavaScript", "-"], {
        stdin: new Blob([source]),
        stdout: "pipe",
        stderr: "pipe",
      });
      expect(out.stderr.toString()).toBe("");
      expect(JSON.parse(out.stdout.toString())).toEqual({
        latin2: "Łš",
        sjis: "あ",
        note: null,
        unknown:
          "This message uses the character set x-no-such-set, which KivoBot could not decode, so some characters may be wrong.",
      });
    },
  );
});

describe("read_mail: HTML as text", () => {
  test("drops styles, scripts, and tags, and decodes entities", async () => {
    const html = [
      "<html><head><style>p{color:red}</style><title>T</title></head><body>",
      "<script>alert(1)</script>",
      "<h1>Invoice&nbsp;112</h1><p>Total: &pound;5 &amp; &lt;tax&gt; &#8364;9 &#x263A;</p>",
      "<p>&ldquo;Yes,&rdquo; she said &mdash; it&rsquo;s &lsquo;fine&rsquo;&hellip; &copy; &reg; &trade; &euro; 1&ndash;2</p>",
      "<ul><li>One</li><li>Two</li></ul>Line<br>break",
      "</body></html>",
    ].join("");
    const found = await read({
      content: "",
      source: single("text/html; charset=UTF-8", "base64", b64(html)),
    });
    expect(found.text).toBe(
      "Invoice 112\nTotal: £5 & <tax> €9 ☺\n“Yes,” she said — it’s ‘fine’… © ® ™ € 1–2\n- One\n- Two\nLine\nbreak",
    );
    expect(found.note).toBeNull();
  });

  test("a > inside a quoted attribute does not end the tag", async () => {
    const html = `<a title="a > b" href='x>y'>Link</a> after`;
    const found = await read({ content: "", source: single("text/html", "7bit", html) });
    expect(found.text).toBe("Link after");
  });

  test("an unclosed script or style is dropped to the end", async () => {
    const html = "<p>Kept</p><script>var secret = 1; document.write('x')";
    const found = await read({ content: "", source: single("text/html", "7bit", html) });
    expect(found.text).toBe("Kept");
  });

  test("only the first 2 MB of HTML is turned into text", async () => {
    const html = `<p>Start</p>${" ".repeat(2_100_000)}<p>Late</p>`;
    const found = await read({ content: "", source: single("text/html", "8bit", html) });
    expect(found.text).toBe("Start");
  });
});

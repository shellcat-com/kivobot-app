// Mail: reads one message as plain text. Reads only.
// Mail's `content` is empty for a message whose body Mail has not downloaded, and can be empty
// or nearly so for a message that is HTML only. Then the text comes from the raw message
// (`source`): in a multipart/alternative its plain text part, else its first part with text,
// with HTML turned into plain text. `note` says why there is no text, or that a character set
// could not be decoded.

const TEXT_LIMIT = 50000;
/** The most of one part's raw body that is decoded. The text is cut at TEXT_LIMIT anyway. */
const RAW_PART_LIMIT = 4000000;
/** The most HTML that is turned into text. */
const HTML_LIMIT = 2000000;
/** Search mail's account name for the On My Mac mailboxes. */
const LOCAL_ACCOUNT = "On My Mac";

const NOT_DOWNLOADED =
  "Mail has not downloaded this message's text, only its subject and sender. Opening the message in Mail downloads it.";
const ONLY_ATTACHMENTS = "This message has no text, only attachments.";
const EMPTY_TEXT = "This message's text is empty.";

// biome-ignore lint/correctness/noUnusedVariables: lib.js calls main().
function main(input) {
  const Mail = Application("Mail");
  const accounts = Mail.accounts.whose({ name: input.account });
  let mailboxes;
  if (accounts.length > 0) {
    mailboxes = accounts[0].mailboxes.whose({ name: input.mailbox });
  } else if (input.account === LOCAL_ACCOUNT) {
    mailboxes = attempt(() => Mail.mailboxes.whose({ name: input.mailbox }), []);
  } else {
    problem("No account in Mail has that name.");
  }
  if (mailboxes.length === 0) problem("That account has no mailbox with that name.");
  const matches = mailboxes[0].messages.whose({ id: input.id });
  if (matches.length === 0) problem("That mailbox has no message with that id. Search again.");
  const message = matches[0];
  const found = messageText(
    () => message.content(),
    () => message.source(),
  );
  const body = capped(found.text, TEXT_LIMIT);
  return {
    id: input.id,
    account: input.account,
    mailbox: input.mailbox,
    subject: text(message.subject()),
    from: text(message.sender()),
    to: attempt(() => message.toRecipients.address(), []).map((a) => text(a)),
    cc: attempt(() => message.ccRecipients.address(), []).map((a) => text(a)),
    date: iso(attempt(() => message.dateReceived(), null)),
    text: body.text,
    truncated: body.truncated,
    note: found.note,
  };
}

/** The message's text, from Mail's content or else from the raw message, and a note. */
function messageText(getContent, getSource) {
  const content = text(attempt(getContent, ""));
  // U+FFFC stands for an attachment in Mail's content. Content of only those is no text.
  if (content.replace(/[\s￼]/g, "") !== "") return { text: content, note: null };
  const source = text(attempt(getSource, ""));
  const split = headerEnd(source);
  if (split < 0 || source.slice(split).trim() === "") return { text: "", note: NOT_DOWNLOADED };
  const seen = { attachments: 0, charsetNote: null };
  const part = bestPart(source, 0, seen);
  if (!part) return { text: "", note: seen.attachments > 0 ? ONLY_ATTACHMENTS : EMPTY_TEXT };
  return { text: part.text, note: seen.charsetNote };
}

/** Where the headers end: the index of the blank line, or -1. */
function headerEnd(raw) {
  const match = /\r?\n\r?\n/.exec(raw);
  return match ? match.index : -1;
}

/** One part's headers, by lower-case name, with folded lines joined, and its body. */
function partHeaders(raw) {
  // A part that starts with a blank line has no headers.
  const bare = /^\r?\n/.exec(raw);
  if (bare) return { headers: {}, body: raw.slice(bare[0].length) };
  const end = headerEnd(raw);
  const block = end < 0 ? raw : raw.slice(0, end);
  const headers = {};
  for (const line of block.replace(/\r?\n[ \t]+/g, " ").split(/\r?\n/)) {
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    const name = line.slice(0, colon).trim().toLowerCase();
    if (!(name in headers)) headers[name] = line.slice(colon + 1).trim();
  }
  return { headers, body: end < 0 ? "" : raw.slice(end).replace(/^\r?\n\r?\n/, "") };
}

/** A parameter of a header such as `text/plain; charset="utf-8"`. */
function headerParam(value, name) {
  const match = new RegExp(`;\\s*${name}\\s*=\\s*("([^"]*)"|[^;\\s]+)`, "i").exec(value || "");
  return match ? (match[2] !== undefined ? match[2] : match[1]) : "";
}

/** A file: a part marked as an attachment, or one that names a file. */
function isFile(headers) {
  const type = headers["content-type"] || "";
  const disposition = headers["content-disposition"] || "";
  if (/^\s*attachment/i.test(disposition)) return true;
  return /;\s*(file)?name\*?(\d+\*?)?\s*=/i.test(`${type};${disposition}`);
}

/** The parts of a multipart body. A boundary counts only at the start of a line. */
function splitParts(body, boundary) {
  const escaped = boundary.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
  const line = new RegExp(`(?:^|\\r?\\n)--${escaped}(--)?[ \\t]*(?=\\r?\\n|$)`, "g");
  const parts = [];
  let start = -1;
  for (let match = line.exec(body); match !== null; match = line.exec(body)) {
    if (start >= 0) parts.push(body.slice(start, match.index));
    if (match[1]) {
      start = -1;
      break;
    }
    start = match.index + match[0].length;
    const lineBreak = /^\r?\n/.exec(body.slice(start, start + 2));
    if (lineBreak) start += lineBreak[0].length;
  }
  // A message cut before its closing boundary keeps its last part.
  if (start >= 0) parts.push(body.slice(start));
  return parts;
}

/**
 * The text of a part, or null when it has none. In a multipart/alternative the plain text
 * part wins over HTML. In any other multipart the first part with text wins. Files are
 * skipped and counted in `seen.attachments`.
 */
function bestPart(raw, depth, seen) {
  const { headers, body } = partHeaders(raw);
  const contentType = headers["content-type"] || "text/plain";
  const type = contentType.split(";")[0].trim().toLowerCase();
  if (isFile(headers)) {
    seen.attachments++;
    return null;
  }
  if (type.startsWith("multipart/")) {
    const boundary = headerParam(contentType, "boundary");
    if (!boundary || depth > 5) return null;
    const alternative = type === "multipart/alternative";
    let other = null;
    for (const piece of splitParts(body, boundary)) {
      const found = bestPart(piece, depth + 1, seen);
      if (!found) continue;
      if (!alternative || found.kind === "plain") return found;
      if (!other) other = found;
    }
    return other;
  }
  if (type !== "text/plain" && type !== "text/html") {
    seen.attachments++;
    return null;
  }
  const decoded = decodePart(
    body.slice(0, RAW_PART_LIMIT),
    (headers["content-transfer-encoding"] || "").trim().toLowerCase(),
    headerParam(contentType, "charset"),
    seen,
  );
  const plain = type === "text/html" ? htmlToText(decoded) : decoded.replace(/\r\n?/g, "\n").trim();
  if (plain.trim() === "") return null;
  return { kind: type === "text/html" ? "html" : "plain", text: plain };
}

/** A part's body as text, undoing its transfer encoding and its character set. */
function decodePart(body, encoding, charset, seen) {
  const encoded = encoding === "base64" || encoding === "quoted-printable";
  // Mail may hand over a body it has already decoded. A character above U+00FF proves it.
  if (!encoded && /[Ā-￿]/.test(body)) return body;
  const bytes = decodeTransfer(body, encoding);
  return decodeCharset(bytes, charset, seen, !encoded);
}

/** The part's body as bytes (numbers 0 to 255), undoing base64 or quoted-printable. */
function decodeTransfer(body, encoding) {
  if (encoding === "base64") return base64Bytes(body);
  const bytes = [];
  if (encoding === "quoted-printable") {
    const joined = body.replace(/=\r?\n/g, "");
    for (let i = 0; i < joined.length; i++) {
      const hex = joined.slice(i + 1, i + 3);
      if (joined[i] === "=" && /^[0-9A-Fa-f]{2}$/.test(hex)) {
        bytes.push(Number.parseInt(hex, 16));
        i += 2;
      } else {
        bytes.push(joined.charCodeAt(i) & 0xff);
      }
    }
    return bytes;
  }
  for (let i = 0; i < body.length; i++) bytes.push(body.charCodeAt(i) & 0xff);
  return bytes;
}

const BASE64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function base64Bytes(body) {
  const clean = body.replace(/[^A-Za-z0-9+/]/g, "");
  const bytes = [];
  for (let i = 0; i + 1 < clean.length; i += 4) {
    const n = [0, 1, 2, 3].map((k) => (i + k < clean.length ? BASE64.indexOf(clean[i + k]) : -1));
    bytes.push((n[0] << 2) | (n[1] >> 4));
    if (n[2] >= 0) bytes.push(((n[1] & 15) << 4) | (n[2] >> 2));
    if (n[3] >= 0) bytes.push(((n[2] & 3) << 6) | n[3]);
  }
  return bytes;
}

function base64Of(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i];
    const b = i + 1 < bytes.length ? bytes[i + 1] : -1;
    const c = i + 2 < bytes.length ? bytes[i + 2] : -1;
    out += BASE64[a >> 2] + BASE64[((a & 3) << 4) | (b < 0 ? 0 : b >> 4)];
    out += b < 0 ? "=" : BASE64[((b & 15) << 2) | (c < 0 ? 0 : c >> 6)];
    out += c < 0 ? "=" : BASE64[c & 63];
  }
  return out;
}

/** Windows-1252 at 0x80 to 0x9F. The five unused places stay as they are. */
const CP1252 = [
  0x20ac, 0x81, 0x201a, 0x192, 0x201e, 0x2026, 0x2020, 0x2021, 0x2c6, 0x2030, 0x160, 0x2039, 0x152,
  0x8d, 0x17d, 0x8f, 0x90, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014, 0x2dc, 0x2122,
  0x161, 0x203a, 0x153, 0x9d, 0x17e, 0x178,
];

/**
 * Bytes as text in the part's character set. UTF-8 (the default), US-ASCII, Latin-1, and
 * Windows-1252 are decoded here; any other set through macOS (Foundation) when the script
 * runs in osascript. A body that was never transfer-encoded may already be text: when it is
 * not valid UTF-8, it is kept as it is.
 */
function decodeCharset(bytes, charset, seen, raw) {
  const name = text(charset).trim().replace(/^"|"$/g, "").toLowerCase();
  if (
    name === "" ||
    name === "utf-8" ||
    name === "utf8" ||
    name === "us-ascii" ||
    name === "ascii"
  ) {
    if (raw) {
      const strict = utf8Text(bytes, true);
      return strict === null ? latin1Text(bytes) : strict;
    }
    return utf8Text(bytes, false);
  }
  if (["iso-8859-1", "latin1", "latin-1", "l1", "iso_8859-1", "iso8859-1"].includes(name)) {
    return latin1Text(bytes);
  }
  if (["windows-1252", "cp1252", "x-cp1252"].includes(name)) {
    let out = "";
    for (const b of bytes)
      out += String.fromCharCode(b >= 0x80 && b <= 0x9f ? CP1252[b - 0x80] : b);
    return out;
  }
  const decoded = foundationText(bytes, name);
  if (decoded !== null) return decoded;
  seen.charsetNote = `This message uses the character set ${name}, which KivoBot could not decode, so some characters may be wrong.`;
  return latin1Text(bytes);
}

function latin1Text(bytes) {
  let out = "";
  for (const b of bytes) out += String.fromCharCode(b);
  return out;
}

/**
 * Bytes as text through macOS, for a character set this file does not decode itself. Null
 * outside osascript, or when macOS does not know the set.
 */
function foundationText(bytes, name) {
  if (typeof ObjC === "undefined" || typeof $ === "undefined") return null;
  try {
    ObjC.import("Foundation");
    ObjC.import("CoreFoundation");
    const cf = $.CFStringConvertIANACharSetNameToEncoding($(name));
    // kCFStringEncodingInvalidId
    if (cf === 0xffffffff || cf === -1) return null;
    const encoding = $.CFStringConvertEncodingToNSStringEncoding(cf);
    const data = $.NSData.alloc.initWithBase64EncodedStringOptions($(base64Of(bytes)), 0);
    const decoded = $.NSString.alloc.initWithDataEncoding(data, encoding);
    if (!decoded || decoded.isNil()) return null;
    return ObjC.unwrap(decoded);
  } catch (_error) {
    return null;
  }
}

/**
 * UTF-8 bytes as text. A byte that does not start a valid sequence, an overlong form, a
 * surrogate, or a code point above U+10FFFF becomes U+FFFD. With `strict`, it returns null.
 */
function utf8Text(bytes, strict) {
  const MIN = [0, 0x80, 0x800, 0x10000];
  let out = "";
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i];
    if (b < 0x80) {
      out += String.fromCharCode(b);
      continue;
    }
    const need =
      b >= 0xc2 && b <= 0xdf ? 1 : b >= 0xe0 && b <= 0xef ? 2 : b >= 0xf0 && b <= 0xf4 ? 3 : 0;
    let code = need === 1 ? b & 31 : need === 2 ? b & 15 : b & 7;
    let ok = need > 0 && i + need < bytes.length;
    for (let k = 1; ok && k <= need; k++) {
      const next = bytes[i + k];
      if ((next & 0xc0) !== 0x80) ok = false;
      else code = (code << 6) | (next & 63);
    }
    if (ok && (code < MIN[need] || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff))) {
      ok = false;
    }
    if (!ok) {
      if (strict) return null;
      out += "�";
      continue;
    }
    out += String.fromCodePoint(code);
    i += need;
  }
  return out;
}

const ENTITIES = {
  nbsp: " ",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "“",
  mdash: "—",
  ndash: "–",
  hellip: "…",
  zwnj: "‌",
  zwj: "‍",
  copy: "©",
  reg: "®",
  trade: "™",
  euro: "€",
  pound: "£",
  bull: "•",
  middot: "·",
  laquo: "«",
  raquo: "»",
};

/** A tag, also when a quoted attribute value holds `>`. */
const TAG = `(?:[^>"']|"[^"<]*"|'[^'<]*')*>`;

/** HTML as readable plain text: no tags, styles, or scripts; one line per block. */
function htmlToText(html) {
  return html
    .slice(0, HTML_LIMIT)
    .replace(/<(script|style)\b[\s\S]*?(?:<\/\1\s*>|$)/gi, "")
    .replace(/<(head|title)\b[\s\S]*?<\/\1\s*>/gi, "")
    .replace(/<!--[\s\S]*?(?:-->|$)/g, "")
    .replace(new RegExp(`<br\\b${TAG}`, "gi"), "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote|table|section)\s*>/gi, "\n")
    .replace(new RegExp(`<li\\b${TAG}`, "gi"), "- ")
    .replace(new RegExp(`<${TAG}`, "g"), "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
      const lower = name.toLowerCase();
      if (lower.startsWith("#x")) return safeCodePoint(Number.parseInt(lower.slice(2), 16), whole);
      if (lower.startsWith("#")) return safeCodePoint(Number.parseInt(lower.slice(1), 10), whole);
      return ENTITIES[lower] !== undefined ? ENTITIES[lower] : whole;
    })
    .replace(/[ \t ]+/g, " ")
    .replace(/ *\r?\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function safeCodePoint(code, fallback) {
  return Number.isInteger(code) &&
    code > 0 &&
    code <= 0x10ffff &&
    !(code >= 0xd800 && code <= 0xdfff)
    ? String.fromCodePoint(code)
    : fallback;
}

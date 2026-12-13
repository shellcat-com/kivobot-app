import { AppGatewayError, guardedFetch } from "@kivobot/app-gateway";
import { type WebPage, WebToolError } from "@kivobot/core/web";
import { htmlToText } from "./html";

// The page reader behind web_fetch (T52b). GET only, public addresses only: every address,
// redirects included, goes through the gateway's address check and is connected to by the
// IP it approved (`guardedFetch`). A plain http address is read over https, because the
// gateway connects to public servers over https only. 10 seconds, 2 MB at most.

export const FETCH_TIMEOUT_MS = 10_000;
export const FETCH_MAX_BYTES = 2 * 1024 * 1024;
export const USER_AGENT = "KivoBot/0.1 (desktop app; reads a page for the user's bot)";

export interface FetchPageOptions {
  /** For tests: a fake network. */
  fetch?: typeof fetch;
  /** For tests: how host names resolve. */
  lookup?: (host: string) => Promise<string[]>;
  timeoutMs?: number;
}

const TEXT_TYPES =
  /^(text\/|application\/(json|xml|xhtml\+xml|ld\+json|rss\+xml|atom\+xml|javascript)|[a-z]+\/[a-z.+-]*\+(json|xml)$)/;

/** A plain reason for a status code, with the next step. */
function statusProblem(status: number): string {
  if (status === 401 || status === 403) {
    return `The site refused the request (status ${status}). The page may need a sign-in; try browser_open.`;
  }
  if (status === 404 || status === 410)
    return `The site has no page at this address (status ${status}). Check the address.`;
  if (status === 429)
    return "The site says too many requests (status 429). Wait a minute and try again.";
  if (status >= 500) return `The site had an error (status ${status}). Try again later.`;
  return `The site answered with status ${status}, not a page. Check the address.`;
}

/** The gateway's refusal, in web_fetch's words. */
function refusal(error: AppGatewayError): WebToolError {
  const message = error.message;
  if (message.includes("token field")) {
    return new WebToolError(
      "web_fetch does not open an address with a key or token in it (such as ?key= or ?token=), so no secret leaks to a site. Remove it and try again.",
    );
  }
  if (message.includes("https://")) {
    return new WebToolError(
      "The page sent web_fetch to a plain http address, which it does not follow. Try the https address instead.",
    );
  }
  if (error.code === "unreachable") return new WebToolError(`${message} Check the address.`);
  return new WebToolError(`${message} web_fetch reads public web pages only.`);
}

/** The address to read, or a refusal: http and https only, and http is read over https. */
export function pageAddress(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    throw new WebToolError(
      "That is not a web address. Give a full address such as https://example.com/page.",
    );
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new WebToolError(
      `web_fetch reads http and https addresses only, not ${url.protocol.replace(":", "")}. For a file on this Mac, use your own file tools.`,
    );
  }
  if (url.protocol === "http:") url.protocol = "https:";
  url.hash = "";
  return url;
}

/** Reads a body up to `max` bytes, then stops. */
async function readCapped(
  response: Response,
  max: number,
): Promise<{ bytes: Uint8Array; cut: boolean }> {
  const reader = response.body?.getReader();
  if (!reader) return { bytes: new Uint8Array(), cut: false };
  const parts: Uint8Array[] = [];
  let size = 0;
  let cut = false;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    const room = max - size;
    if (value.length >= room) {
      parts.push(value.subarray(0, room));
      size += room;
      cut = true;
      await reader.cancel().catch(() => {});
      break;
    }
    parts.push(value);
    size += value.length;
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return { bytes, cut };
}

function decode(bytes: Uint8Array, contentType: string): string {
  const charset = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1] ?? "utf-8";
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder("utf-8").decode(bytes);
  }
}

/** How much of a body with no content type is looked at. */
const SNIFF_BYTES = 4_096;

/**
 * Whether a body that came with no content type is clearly text: its first 4 KB are valid
 * UTF-8 with no control bytes but tab, line feed, form feed, and carriage return. An image,
 * an archive, a PDF's binary part, or UTF-16 fails. An empty body passes.
 */
export function looksLikeText(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, SNIFF_BYTES);
  for (const byte of head) {
    if (byte < 0x09 || (byte > 0x0d && byte < 0x20) || byte === 0x0b || byte === 0x7f) return false;
  }
  // A character cut by the 4 KB line is left out of the check.
  let end = head.length;
  if (bytes.length > head.length) {
    let start = end - 1;
    while (start > 0 && end - start < 4 && ((head[start] ?? 0) & 0xc0) === 0x80) start--;
    const lead = head[start] ?? 0;
    const needs = lead >= 0xf0 ? 4 : lead >= 0xe0 ? 3 : lead >= 0xc0 ? 2 : 1;
    if (needs > end - start) end = start;
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(head.subarray(0, end));
    return true;
  } catch {
    return false;
  }
}

/** Reads one public page as plain text. Throws `WebToolError` with the reason. */
export async function fetchPage(
  raw: string,
  signal: AbortSignal,
  options: FetchPageOptions = {},
): Promise<WebPage> {
  const url = pageAddress(raw);
  const get = guardedFetch("app", {
    ...(options.fetch ? { fetch: options.fetch } : {}),
    ...(options.lookup ? { lookup: options.lookup } : {}),
  });
  const timeout = AbortSignal.timeout(options.timeoutMs ?? FETCH_TIMEOUT_MS);
  const both = AbortSignal.any([signal, timeout]);
  let response: Response;
  let body: { bytes: Uint8Array; cut: boolean };
  try {
    response = await get(url, {
      method: "GET",
      headers: {
        "user-agent": USER_AGENT,
        accept: "text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5",
      },
      signal: both,
    });
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel().catch(() => {});
      throw new WebToolError("The page redirected too many times. Try the final address instead.");
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new WebToolError(statusProblem(response.status));
    }
    const type = (response.headers.get("content-type") ?? "").toLowerCase();
    if (type && !TEXT_TYPES.test(type.split(";")[0]?.trim() ?? "")) {
      await response.body?.cancel().catch(() => {});
      throw new WebToolError(
        `This address is a ${type.split(";")[0]} file, not a page web_fetch can read. Look for an HTML version of it.`,
      );
    }
    body = await readCapped(response, FETCH_MAX_BYTES);
    // No content type: the bytes decide. Anything that is not clearly text is refused.
    if (!type.trim() && !looksLikeText(body.bytes)) {
      throw new WebToolError(
        "This address does not say what kind of file it is, and it is not plain text or a page, so web_fetch cannot read it. Look for an HTML version of it.",
      );
    }
  } catch (error) {
    if (error instanceof WebToolError) throw error;
    if (error instanceof AppGatewayError) throw refusal(error);
    if (timeout.aborted) {
      throw new WebToolError(
        "The page did not answer within 10 seconds. Try again later, or try another address.",
      );
    }
    if (signal.aborted) throw new WebToolError("The request was stopped before it finished.");
    throw new WebToolError(
      `Could not reach ${url.hostname}. Check the address, or try again if this Mac is offline. A site that answers over plain http only cannot be read.`,
    );
  }

  const type = response.headers.get("content-type") ?? "";
  const source = decode(body.bytes, type);
  const isHtml = /html|xml/i.test(type) || (!type && /^\s*</.test(source));
  const read = isHtml ? htmlToText(source) : { title: null, text: source.trim() };
  const note = body.cut ? "\n\n[KivoBot read the first 2 MB of this page only.]" : "";
  return {
    url: response.url || url.href,
    title: read.title,
    text: `${read.text}${read.text && note ? note : ""}`,
  };
}

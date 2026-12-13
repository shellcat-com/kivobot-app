import { randomBytes } from "node:crypto";
import { PAGE_LIMITS, type PageKind } from "@kivobot/contracts";
import type { Logger } from "@kivobot/core/ports";
import type { Server } from "bun";
import { readNoFollow, walk } from "./store";
import { otherFileMax, otherFileType, safePart } from "./types";

// The pages origin (M2, T50, ADR 0023). A second listener on 127.0.0.1, on a port the system
// picks, addressed as http://localhost:<port>. The host name differs from the app's
// (127.0.0.1), so the app's session cookie is never sent here, and nothing here reads or sets
// a cookie. It answers GET and HEAD for `Host: localhost:<port>` only, under `/v/<token>/`
// and `/w/<token>/`. A token comes from `pages.frameUrl` or `pages.open`: 128 random bits for
// one page version, for one hour.
//
// `/v/<token>/`: the page file and, for HTML, the other files that were copied beside the
// version when it was saved (no `..`, no hidden files, at most 50 files). Nothing is read from
// the bot's folder. Every answer carries the strict policy: scripts may run, but the page
// reaches no network, no KivoBot, and no other frame.
//
// `/w/<token>/<name>`: the wrapper for "Open in browser". A small document with no script
// that shows the page in a frame. Its own policy lets its frame load this origin only, so a
// page that tries to go to another address is stopped in the browser too.

export const TOKEN_TTL_MS = 60 * 60 * 1000;
const TOKEN = /^[A-Za-z0-9_-]{22}$/;

/** What one token opens. */
export interface PageGrant {
  pageId: string;
  version: number;
  kind: PageKind;
  /** The page's own name in the address, such as `report.html`. */
  fileName: string;
  /** The version copy in the data folder. */
  file: string;
  /** For HTML: the folder in the data folder that holds the version's other files. */
  others: string | null;
}

interface Issued extends PageGrant {
  expiresAt: number;
  served: Set<string>;
}

/** The content-security-policy of a page answer. PDFs get no sandbox, so the viewer works. */
export function pagePolicy(ancestors: readonly string[], kind: "html" | "pdf"): string {
  const frameAncestors = ancestors.length > 0 ? ancestors.join(" ") : "'none'";
  const parts = [
    "default-src 'none'",
    kind === "pdf" ? "script-src 'none'" : "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "media-src 'self' data: blob:",
    "connect-src 'none'",
    "form-action 'none'",
    "base-uri 'none'",
    "object-src 'none'",
    "frame-src 'none'",
    "worker-src 'none'",
    "manifest-src 'none'",
    // No WebRTC: a peer connection would reach the network past connect-src.
    "webrtc 'block'",
    `frame-ancestors ${frameAncestors}`,
  ];
  if (kind === "html") parts.push("sandbox allow-scripts");
  return parts.join("; ");
}

/**
 * The policy of the "Open in browser" wrapper: nothing loads but its one frame, and that
 * frame may hold this origin only, now and after any navigation.
 */
export const WRAPPER_POLICY =
  "default-src 'none'; frame-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'";

export const PAGE_HEADERS: Readonly<Record<string, string>> = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
  "cross-origin-opener-policy": "same-origin",
  // No look-ups of host names a page lists in its links.
  "x-dns-prefetch-control": "off",
  "permissions-policy":
    "camera=(), microphone=(), geolocation=(), clipboard-read=(), clipboard-write=(), usb=(), payment=()",
};

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** The wrapper document: one frame, no script. `src` is the page's address on this origin. */
export function wrapperDocument(fileName: string, src: string, kind: "html" | "pdf"): string {
  const name = escapeHtml(fileName);
  // A PDF needs the browser's own viewer, which a sandboxed frame does not get (ADR 0023).
  const sandbox = kind === "html" ? ' sandbox="allow-scripts"' : "";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${name}</title>
<style>html,body{height:100%;margin:0}iframe{display:block;width:100%;height:100%;border:0}</style>
</head>
<body>
<iframe src="${escapeHtml(src)}" title="${name}"${sandbox} referrerpolicy="no-referrer" allow=""></iframe>
</body>
</html>
`;
}

export interface PagesOriginOptions {
  log: Logger;
  /** For tests. */
  now?: () => number;
  /** For tests: no listener, `handle` only. */
  listen?: boolean;
  /**
   * The port of the last start, tried first. An open KivoBot window names the pages origin in
   * its own policy, so the same port after a restart keeps its pages working without a reload.
   */
  preferredPort?: number;
}

export class PagesOrigin {
  readonly port: number;
  /** `http://localhost:<port>`. */
  readonly origin: string;
  private readonly tokens = new Map<string, Issued>();
  private readonly now: () => number;
  private readonly server: Server<undefined> | null;
  private ancestors: string[] = [];

  constructor(private readonly options: PagesOriginOptions) {
    this.now = options.now ?? Date.now;
    if (options.listen === false) {
      this.server = null;
      this.port = 0;
    } else {
      this.server = this.listen(options.preferredPort);
      this.port = this.server.port ?? 0;
    }
    this.origin = `http://localhost:${this.port}`;
  }

  private listen(preferred: number | undefined): Server<undefined> {
    const serve = (port: number) =>
      Bun.serve({ hostname: "127.0.0.1", port, fetch: (req) => this.handle(req) });
    if (preferred !== undefined && Number.isInteger(preferred) && preferred >= 1024) {
      try {
        return serve(preferred);
      } catch {
        // Taken since the last start: any free port.
      }
    }
    return serve(0);
  }

  /** The origins that may frame a page: the daemon's, and the dev server's in dev. */
  setAncestors(origins: readonly string[]): void {
    this.ancestors = [...new Set(origins.filter((o) => /^https?:\/\/[^\s;,']+$/.test(o)))];
  }

  /** Who may frame a page: the app, and this origin's own wrapper. */
  private framers(): string[] {
    return [...this.ancestors, this.origin];
  }

  /**
   * A fresh address for one page version, valid for an hour. `url` is the page itself, for the
   * app's frame; `wrapperUrl` is the wrapper around it, for the browser.
   */
  issue(grant: PageGrant): { url: string; wrapperUrl: string; expiresAt: number } {
    this.sweep();
    const token = randomBytes(16).toString("base64url");
    const expiresAt = this.now() + TOKEN_TTL_MS;
    this.tokens.set(token, { ...grant, expiresAt, served: new Set() });
    const name = encodeURIComponent(grant.fileName);
    return {
      url: `${this.origin}/v/${token}/${name}`,
      wrapperUrl: `${this.origin}/w/${token}/${name}`,
      expiresAt,
    };
  }

  stop(): void {
    this.server?.stop(true);
    this.tokens.clear();
  }

  private sweep(): void {
    const now = this.now();
    for (const [token, issued] of this.tokens)
      if (issued.expiresAt <= now) this.tokens.delete(token);
  }

  private refuse(status: number, text: string, extra: Record<string, string> = {}): Response {
    return new Response(text, {
      status,
      headers: {
        ...PAGE_HEADERS,
        "content-type": "text/plain; charset=utf-8",
        "content-security-policy": pagePolicy(this.framers(), "html"),
        ...extra,
      },
    });
  }

  /** Answers one request. Public for tests. */
  handle(req: Request): Response {
    if (req.method !== "GET" && req.method !== "HEAD") {
      return this.refuse(405, "Method not allowed", { allow: "GET, HEAD" });
    }
    const host = req.headers.get("host")?.trim().toLowerCase();
    if (host !== `localhost:${this.port}`) {
      this.options.log.warn("pages.origin_refused", { reason: "host" });
      return this.refuse(403, "Forbidden");
    }
    let pathname: string;
    try {
      pathname = new URL(req.url).pathname;
    } catch {
      return this.refuse(400, "Bad request");
    }
    const match = /^\/(v|w)\/([^/]+)\/(.+)$/.exec(pathname);
    if (!match) return this.refuse(404, "Not found");
    const token = match[2] as string;
    const issued = TOKEN.test(token) ? this.tokens.get(token) : undefined;
    if (!issued || issued.expiresAt <= this.now()) {
      if (issued) this.tokens.delete(token);
      return this.refuse(403, "This page address has run out. Open the page again in KivoBot.");
    }
    const head = req.method === "HEAD";
    const isPage =
      match[3] === encodeURIComponent(issued.fileName) ||
      decodePath(match[3] as string) === issued.fileName;
    if (match[1] === "w") {
      if (!isPage || (issued.kind !== "html" && issued.kind !== "pdf")) {
        return this.refuse(404, "Not found");
      }
      return this.serveWrapper(issued, token, head);
    }
    if (isPage) return this.servePage(issued, head);
    const rest = decodePath(match[3] as string);
    if (rest === null) return this.refuse(404, "Not found");
    if (issued.kind !== "html" || issued.others === null) return this.refuse(404, "Not found");
    return this.serveOther(issued, issued.others, rest, head);
  }

  private headers(kind: "html" | "pdf", type: string, bytes: number): Record<string, string> {
    return {
      ...PAGE_HEADERS,
      "content-type": type,
      "content-length": String(bytes),
      "content-security-policy": pagePolicy(this.framers(), kind),
    };
  }

  private serveWrapper(issued: Issued, token: string, head: boolean): Response {
    const src = `/v/${token}/${encodeURIComponent(issued.fileName)}`;
    const kind = issued.kind === "pdf" ? "pdf" : "html";
    const body = new TextEncoder().encode(wrapperDocument(issued.fileName, src, kind));
    return new Response(head ? null : body, {
      headers: {
        ...PAGE_HEADERS,
        "content-type": "text/html; charset=utf-8",
        "content-length": String(body.length),
        "content-security-policy": WRAPPER_POLICY,
      },
    });
  }

  private servePage(issued: Issued, head: boolean): Response {
    let data: Uint8Array<ArrayBuffer>;
    try {
      data = readNoFollow(issued.file);
    } catch {
      return this.refuse(404, "Not found");
    }
    issued.served.add(issued.fileName);
    const kind = issued.kind === "pdf" ? "pdf" : "html";
    const type = kind === "pdf" ? "application/pdf" : "text/html; charset=utf-8";
    return new Response(head ? null : data, { headers: this.headers(kind, type, data.length) });
  }

  /** One of the files copied beside the version. Never a file in the bot's folder. */
  private serveOther(issued: Issued, others: string, rest: string, head: boolean): Response {
    const type = otherFileType(rest);
    if (!type) return this.refuse(404, "Not found");
    if (!issued.served.has(rest) && issued.served.size >= PAGE_LIMITS.htmlFolderFiles) {
      return this.refuse(429, "This page loads too many files.");
    }
    const found = walk(others, rest);
    if (!found.ok) return this.refuse(404, "Not found");
    const max = otherFileMax(type);
    if (found.bytes > max) return this.refuse(404, "Not found");
    let data: Uint8Array<ArrayBuffer>;
    try {
      data = readNoFollow(found.full, max);
    } catch {
      return this.refuse(404, "Not found");
    }
    issued.served.add(rest);
    return new Response(head ? null : data, { headers: this.headers("html", type, data.length) });
  }
}

/**
 * The part of the address after the token as a path with `/` between parts, or null when a
 * part is empty, `.`, `..`, hidden, or holds a backslash or a control character.
 */
export function decodePath(raw: string): string | null {
  const parts: string[] = [];
  for (const piece of raw.split("/")) {
    let part: string;
    try {
      part = decodeURIComponent(piece);
    } catch {
      return null;
    }
    if (!safePart(part)) return null;
    parts.push(part);
  }
  return parts.join("/");
}

import type { Item, ToolCallItem } from "@kivobot/contracts";

// Where a run's answer came from (M2, T52): the pages its web tools fetched and found, then the
// links in its reply. Every engine names its web tools its own way, so this reads each shape:
// - Claude Code: `WebFetch` (input `url`) and `WebSearch` (output `Links: [{"title","url"}]`),
// - Codex: `webSearch`, whose query is the address when it opens a page,
// - ACP engines: a `fetch` tool with a `url` in its input,
// - KivoBot's own `web_search` and `web_fetch`, which any engine calls as an MCP tool: the
//   search output gives each result's address on its own line, the fetch input has `url`.
// Only http and https, one entry per address, at most MAX_SOURCES.

export const MAX_SOURCES = 20;

export interface Source {
  url: string;
  /** The host without `www.`, as the chip shows it. */
  host: string;
  /**
   * The host as it is, for the site icon, when a web tool of this run fetched a page from it.
   * null for a host the run only named, in search results or in a reply: no icon is fetched
   * for those, so a reply cannot make this Mac contact a site by naming it.
   */
  iconHost: string | null;
  /** The page's title when a tool gave one. */
  title: string | null;
}

/** An http or https address, or null. */
export function webUrl(text: string): URL | null {
  try {
    const url = new URL(text.trim());
    return (url.protocol === "http:" || url.protocol === "https:") && url.hostname !== ""
      ? url
      : null;
  } catch {
    return null;
  }
}

/** One key for one address: no fragment, no trailing slash, either scheme. */
function keyOf(url: URL): string {
  const path = url.pathname.replace(/\/+$/, "");
  return `${url.hostname.toLowerCase()}${url.port ? `:${url.port}` : ""}${path}${url.search}`;
}

export function displayHost(url: URL): string {
  return url.hostname.toLowerCase().replace(/^www\./, "");
}

/** Characters an address in running text does not end with. */
const TRAILING = /[.,;:!?)\]}'"»”’]+$/;
const URL_IN_TEXT = /https?:\/\/[^\s<>"'`\])}]+/g;
const MARKDOWN_LINK = /\[([^\]\n]{1,300})\]\((https?:\/\/[^\s)]+)\)/g;

function cleanTitle(text: string): string | null {
  const title = text
    .replace(/^\s*(?:\d+[.)]|[-*•]|title:|#+)\s*/i, "")
    .replace(/\*\*|__/g, "")
    .trim();
  return title === "" || webUrl(title) ? null : title.slice(0, 200);
}

interface Found {
  url: string;
  title: string | null;
  /** A web tool opened this address and finished. Left out: the address was only named. */
  fetched?: boolean;
}

/** Addresses and titles in a tool's text: Markdown links, JSON objects, then bare addresses. */
export function linksInText(text: string): Found[] {
  const out: Found[] = [];
  for (const m of text.matchAll(MARKDOWN_LINK)) {
    out.push({ url: m[2] as string, title: cleanTitle(m[1] as string) });
  }
  for (const m of text.matchAll(/\{[^{}]{0,2000}\}/g)) {
    try {
      const value = JSON.parse(m[0]) as Record<string, unknown>;
      const url = value.url ?? value.link ?? value.href;
      if (typeof url === "string") {
        out.push({ url, title: typeof value.title === "string" ? cleanTitle(value.title) : null });
      }
    } catch {
      // Not JSON: its addresses are read below as bare ones.
    }
  }
  const lines = text.split(/\r?\n/);
  let previous: string | null = null;
  for (const line of lines) {
    const urls = [...line.matchAll(URL_IN_TEXT)].map((m) => m[0].replace(TRAILING, ""));
    if (urls.length === 0) {
      if (line.trim() !== "") previous = line;
      continue;
    }
    // An address alone on its line (perhaps after a label) takes the line above as its title.
    const rest = line
      .replace(URL_IN_TEXT, "")
      .replace(/^\s*(?:url|address|link|source)?:?\s*/i, "");
    const alone = urls.length === 1 && rest.replace(/[-*•\s]/g, "") === "";
    for (const url of urls) {
      out.push({ url, title: alone && previous ? cleanTitle(previous) : null });
    }
    previous = null;
  }
  return out;
}

/** Links in a reply, without the ones inside code. */
export function linksInReply(text: string): Found[] {
  const prose = text.replace(/```[\s\S]*?(```|$)/g, " ").replace(/`[^`\n]*`/g, " ");
  return linksInText(prose).map((f) => ({ url: f.url, title: null }));
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** The addresses an input names: `url`, `uri`, `href`, one level down too (Codex `action`). */
function inputUrls(input: unknown): string[] {
  if (!isObject(input)) return [];
  const out: string[] = [];
  const read = (o: Record<string, unknown>) => {
    for (const key of ["url", "uri", "href"]) {
      const v = o[key];
      if (typeof v === "string") out.push(v);
    }
  };
  read(input);
  for (const value of Object.values(input)) if (isObject(value)) read(value);
  return out;
}

type WebTool = "fetch" | "search";

/** Which web tool a tool call is, by its kind or, for an MCP tool, by its name. */
export function webToolOf(
  item: Pick<ToolCallItem, "toolKind" | "title" | "input">,
): WebTool | null {
  if (item.toolKind === "web_fetch") return "fetch";
  if (item.toolKind === "web_search") return "search";
  const tool = isObject(item.input) && typeof item.input.tool === "string" ? item.input.tool : "";
  const name = `${item.title} ${tool}`.toLowerCase();
  if (name.includes("web_fetch")) return "fetch";
  if (name.includes("web_search")) return "search";
  return null;
}

/** The title a fetch result starts with: `Title: …` or a `# …` heading on its first line. */
function fetchTitle(output: string | null): string | null {
  const first = output?.split(/\r?\n/).find((l) => l.trim() !== "") ?? "";
  const m = /^\s*(?:title:\s*|#\s+)(.+)$/i.exec(first);
  return m ? cleanTitle(m[1] as string) : null;
}

function toolSources(item: ToolCallItem): Found[] {
  const tool = webToolOf(item);
  if (!tool) return [];
  // A page a tool opened and read: its site was contacted in this run.
  const fetched = item.status === "completed";
  if (tool === "fetch") {
    const title = fetched ? fetchTitle(item.output) : null;
    return inputUrls(item.input).map((url) => ({ url, title, fetched }));
  }
  const found: Found[] = inputUrls(item.input).map((url) => ({ url, title: null, fetched }));
  // Codex opens a page as a search whose query is the address.
  const query = isObject(item.input) ? item.input.query : null;
  if (typeof query === "string" && webUrl(query)) found.push({ url: query, title: null, fetched });
  if (item.output) found.push(...linksInText(item.output));
  return found;
}

/**
 * The sources of one run, from its items in order: web tool calls first, then links in the
 * replies. A later mention of an address only adds a title it lacked.
 */
export function sourcesOf(items: readonly Item[]): Source[] {
  const found: Found[] = [];
  const replies: Found[] = [];
  for (const item of items) {
    if (item.kind === "tool_call") found.push(...toolSources(item));
    else if (item.kind === "bot_message") replies.push(...linksInReply(item.text));
  }
  // The hosts a web tool fetched a page from in this run. Only these get a site icon.
  const fetchedHosts = new Set<string>();
  for (const f of found) {
    const url = f.fetched ? webUrl(f.url) : null;
    if (url) fetchedHosts.add(url.hostname.toLowerCase());
  }
  const byKey = new Map<string, Source>();
  for (const f of [...found, ...replies]) {
    const url = webUrl(f.url);
    if (!url) continue;
    url.hash = "";
    const key = keyOf(url);
    const known = byKey.get(key);
    if (known) {
      if (!known.title && f.title) known.title = f.title;
      continue;
    }
    if (byKey.size >= MAX_SOURCES) continue;
    byKey.set(key, {
      url: url.href,
      host: displayHost(url),
      iconHost: fetchedHosts.has(url.hostname.toLowerCase()) ? url.hostname.toLowerCase() : null,
      title: f.title,
    });
  }
  return [...byKey.values()];
}

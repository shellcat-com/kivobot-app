import type { PageItem, PageVersion } from "@kivobot/contracts";
import { call } from "../../client/rpc";
import { tauriInternals } from "../desktop";

// The daemon's pages routes and RPCs (M2, T50). Markdown, CSV, and images come from the app's
// own origin with the session cookie; HTML and PDF from the pages origin, in a locked frame.

/** The address of one version of a Markdown, CSV, or image page on the app's origin. */
export function pageFileUrl(
  page: Pick<PageItem, "botId" | "pageId">,
  version: number,
  head = false,
) {
  return `/pages/${encodeURIComponent(page.botId)}/${encodeURIComponent(page.pageId)}/${version}${head ? "?head=1" : ""}`;
}

export class PageLoadError extends Error {
  constructor(
    message: string,
    readonly status: number | null = null,
  ) {
    super(message);
    this.name = "PageLoadError";
  }
}

async function fetchPage(url: string, signal?: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { credentials: "same-origin", ...(signal ? { signal } : {}) });
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new PageLoadError("KivoBot did not answer.");
  }
  if (!res.ok) {
    throw new PageLoadError(
      res.status === 404 ? "That version is no longer kept." : `KivoBot answered ${res.status}.`,
      res.status,
    );
  }
  return res;
}

/** The text of a Markdown or CSV version. `head` reads the first 16 KB, for a preview. */
export async function fetchPageText(
  page: Pick<PageItem, "botId" | "pageId">,
  version: number,
  options: { head?: boolean; signal?: AbortSignal } = {},
): Promise<string> {
  const res = await fetchPage(pageFileUrl(page, version, options.head), options.signal);
  return res.text();
}

export async function fetchPageBlob(
  page: Pick<PageItem, "botId" | "pageId">,
  version: number,
): Promise<Blob> {
  return (await fetchPage(pageFileUrl(page, version))).blob();
}

export function getPage(pageId: string): Promise<{ page: PageItem; versions: PageVersion[] }> {
  return call("pages.get", { pageId });
}

export function frameUrl(pageId: string, version?: number) {
  return call("pages.frameUrl", { pageId, ...(version === undefined ? {} : { version }) });
}

export function openPage(pageId: string, target: "browser" | "finder", version?: number) {
  return call("pages.open", { pageId, target, ...(version === undefined ? {} : { version }) });
}

/** True inside the Mac app, where `window.print()` does nothing. */
export function inDesktopApp(): boolean {
  return tauriInternals() !== null;
}

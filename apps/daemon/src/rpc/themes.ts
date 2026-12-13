import type { CommunityTheme, CustomThemeDraft } from "@kivobot/contracts";
import { THEME_LIMITS } from "@kivobot/contracts";
import { CoreError, type Runtime } from "@kivobot/core";
import { type ExtensionTheme, OpenVsxClient, PREVIEW_MAX, ThemeStore } from "@kivobot/core/themes";
import {
  fromVsCodeTheme,
  parseJsonc,
  previewColors,
  sanitizeThemeCss,
} from "@kivobot/ui/custom-theme";
import type { HandlerMap, RpcContext } from "./types";

// Custom themes and community themes (T27). Themes are files in the data folder's
// `themes/` (core/themes). Community themes come from Open VSX, fetched here, never by the
// browser. A search also reads the first few results' themes for their preview colours;
// the client keeps what it read, so importing one of them right after is quick.

/** How many results get preview colours, and how long the search waits for them. */
const PREVIEWS = 8;
const PREVIEW_WAIT_MS = 8_000;
const PREVIEW_PARALLEL = 4;

interface Services {
  store: ThemeStore;
  openVsx: OpenVsxClient;
  /** Stops the last search's preview downloads when a new search starts. */
  previews: AbortController | null;
}

const services = new WeakMap<Runtime, Services>();

function of(ctx: RpcContext): Services {
  let found = services.get(ctx.runtime);
  if (!found) {
    // In dev mode a test can point the daemon at a fake Open VSX.
    const baseUrl = ctx.config.dev ? process.env.KIVOBOT_OPENVSX_URL : undefined;
    found = {
      store: new ThemeStore({
        dataDir: ctx.config.dataDir,
        hub: ctx.runtime.hub,
        clock: ctx.runtime.clock,
        log: ctx.runtime.log,
      }),
      openVsx: new OpenVsxClient({ fetch: (url, init) => fetch(url, init), baseUrl }),
      previews: null,
    };
    services.set(ctx.runtime, found);
  }
  return found;
}

const SCHEME_OF_UI_THEME: Record<string, "light" | "dark"> = {
  vs: "light",
  "hc-light": "light",
  "vs-dark": "dark",
  "hc-black": "dark",
};

/** One theme inside an extension as a draft. Null when its file cannot be read. */
export function toDraft(
  theme: ExtensionTheme,
  source: { extensionId: string; version: string },
): CustomThemeDraft | null {
  let json: unknown;
  try {
    json = parseJsonc(theme.text);
  } catch {
    return null;
  }
  if (typeof json !== "object" || json === null || Array.isArray(json)) return null;
  const record = json as Record<string, unknown>;
  const hint = SCHEME_OF_UI_THEME[theme.uiTheme];
  const typed = typeof record.type === "string" || !hint ? record : { ...record, type: hint };
  const mapped = fromVsCodeTheme(typed, theme.label || "Community theme");
  const name = (theme.label.trim() || mapped.name).slice(0, THEME_LIMITS.name);
  return {
    name,
    scheme: mapped.scheme,
    colors: mapped.colors,
    css: "",
    source: { kind: "openvsx", extensionId: source.extensionId, version: source.version },
  };
}

/** Runs `fn` over `items`, at most `limit` at a time. */
async function eachLimited<T>(items: T[], limit: number, fn: (item: T) => Promise<void>) {
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++] as T;
      await fn(item);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
}

export const handlers: HandlerMap = {
  "themes.list": (_params, ctx) => ({ themes: of(ctx).store.list() }),

  "themes.save": (params, ctx) => {
    // The daemon has no CSS parser, so it checks the text: size in bytes, braces, quotes, and
    // nothing that loads. The web app's allow-list pass runs before any CSS is applied.
    const css = sanitizeThemeCss(params.css);
    if (css.error) throw new CoreError("invalid", css.error);
    return of(ctx).store.save(params);
  },

  "themes.remove": (params, ctx) => {
    of(ctx).store.remove(params.id);
    return { ok: true };
  },

  "themes.searchCommunity": async (params, ctx) => {
    const services = of(ctx);
    const { openVsx } = services;
    // A new search (often the next keystroke) stops the previews the last one started.
    services.previews?.abort();
    const stop = new AbortController();
    services.previews = stop;
    const hits = await openVsx.search(params.query, THEME_LIMITS.searchResults);
    const colors = new Map<string, string[]>();
    const previews = eachLimited(hits.slice(0, PREVIEWS), PREVIEW_PARALLEL, async (hit) => {
      if (stop.signal.aborted) return;
      try {
        // Previews skip extensions over 5 MB. Import still reads them.
        const themes = await openVsx.themes(hit.extensionId, hit.version, {
          signal: stop.signal,
          maxBytes: PREVIEW_MAX,
        });
        for (const theme of themes) {
          const draft = toDraft(theme, hit);
          if (draft) {
            colors.set(hit.extensionId, previewColors(draft.colors));
            return;
          }
        }
      } catch {
        // No preview for this one. The result still shows.
      }
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      previews,
      new Promise<void>((r) => {
        timer = setTimeout(r, PREVIEW_WAIT_MS);
      }),
    ]);
    clearTimeout(timer);
    const results: CommunityTheme[] = hits.map((hit) => ({
      ...hit,
      colors: colors.get(hit.extensionId) ?? [],
    }));
    return { results };
  },

  "themes.importCommunity": async (params, ctx) => {
    const themes = await of(ctx).openVsx.themes(params.extensionId, params.version);
    const chosen = params.label ? themes.filter((t) => t.label === params.label) : themes;
    if (chosen.length === 0) {
      throw new CoreError("not_found", "That theme is not in this extension.");
    }
    const drafts = chosen
      .map((t) => toDraft(t, params))
      .filter((d): d is CustomThemeDraft => d !== null);
    if (drafts.length === 0) {
      throw new CoreError("invalid", "The themes in this extension could not be read.");
    }
    return { drafts };
  },
};

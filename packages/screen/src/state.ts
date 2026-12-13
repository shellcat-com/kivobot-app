import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ApprovedSite } from "@kivobot/core/screen";

// Each bot's browser folder, <data>/bots/<botId>/browser/ (M2, T42): the persistent profile,
// Chromium's download scratch folder, and state.json with the bot's own switch and the sites
// the user allowed. It lives here, not in the database, so it goes with the profile.

export interface BotScreenState {
  enabled: boolean;
  /** Each allowed site, and whether the user allowed it as a local address. */
  sites: ApprovedSite[];
}

/**
 * A site from state.json. Files from before the review round hold plain names; those count as
 * allowed while public only, so a local one is asked about again.
 */
function siteFrom(raw: unknown): ApprovedSite | null {
  if (typeof raw === "string" && raw.length > 0) return { site: raw, local: false };
  if (typeof raw !== "object" || raw === null) return null;
  const { site, local } = raw as { site?: unknown; local?: unknown };
  return typeof site === "string" && site.length > 0 ? { site, local: local === true } : null;
}

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;
const MAX_SITES = 500;

export class ScreenFolders {
  private readonly cache = new Map<string, BotScreenState>();

  constructor(private readonly dataDir: string) {}

  /** <data>/bots, where every bot's browser folder lives. */
  botsDir(): string {
    return join(this.dataDir, "bots");
  }

  /** The bot's browser folder. Throws for an id that is not a plain id. */
  dir(botId: string): string {
    if (!SAFE_ID.test(botId)) throw new Error("That bot id is not valid.");
    return join(this.dataDir, "bots", botId, "browser");
  }

  profileDir(botId: string): string {
    return join(this.dir(botId), "profile");
  }

  downloadsDir(botId: string): string {
    return join(this.dir(botId), "downloads-in-progress");
  }

  read(botId: string): BotScreenState {
    const cached = this.cache.get(botId);
    if (cached) return cached;
    let state: BotScreenState = { enabled: false, sites: [] };
    try {
      const raw = JSON.parse(readFileSync(join(this.dir(botId), "state.json"), "utf8")) as {
        enabled?: unknown;
        sites?: unknown;
      };
      state = {
        enabled: raw.enabled === true,
        sites: Array.isArray(raw.sites)
          ? raw.sites
              .map(siteFrom)
              .filter((s): s is ApprovedSite => s !== null)
              .slice(0, MAX_SITES)
          : [],
      };
    } catch {
      // No file yet, or a broken one: the defaults.
    }
    this.cache.set(botId, state);
    return state;
  }

  write(botId: string, state: BotScreenState): void {
    const dir = this.dir(botId);
    mkdirSync(dir, { recursive: true });
    const bySite = new Map<string, ApprovedSite>();
    for (const s of state.sites) bySite.set(s.site, { site: s.site, local: s.local });
    const next = { enabled: state.enabled, sites: [...bySite.values()].slice(-MAX_SITES) };
    const tmp = join(dir, "state.json.tmp");
    writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
    renameSync(tmp, join(dir, "state.json"));
    this.cache.set(botId, next);
  }

  /** Deletes the bot's browser folder: profile, sign-ins, and state. */
  remove(botId: string): void {
    this.cache.delete(botId);
    rmSync(this.dir(botId), { recursive: true, force: true });
  }
}

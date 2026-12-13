import type { Runtime } from "../runtime";
import type { ApprovedSite, ScreenCard, Site } from "./policy";

// What the browser tools need from the daemon (M2, T42): the screen manager in
// packages/screen, seen through a port so core and the bot tools do not import Playwright.

/** One thing a bot asks its browser to do. Refs come from the last `snapshot`. */
export type BrowserAction =
  | { kind: "open"; url: string }
  | { kind: "snapshot" }
  | { kind: "click"; ref: string }
  | { kind: "type"; ref: string; text: string; submit: boolean }
  | { kind: "press"; key: string }
  | { kind: "back" }
  | { kind: "screenshot" }
  | { kind: "close" };

export type CardAnswer = "allowed" | "denied" | "later" | "closed";

/** How the manager reaches the user during one tool call. The browser tools provide it. */
export interface ScreenHooks {
  /** The engine takes images in a tool result. Otherwise a screenshot is saved to the workspace. */
  images: boolean;
  signal: AbortSignal;
  /**
   * Shows the user an approval card and waits by the waiting rule. `onLate` runs when the
   * answer comes after the call returned; its text reaches the bot in a reply run.
   */
  ask(card: ScreenCard, onLate: (allowed: boolean) => string | null): Promise<CardAnswer>;
  /**
   * Waits by the waiting rule for the user to give the browser back. `onLate` runs when they
   * do after the call returned.
   */
  waitForUser(back: Promise<void>, onLate: () => string | null): Promise<"back" | "later">;
}

export interface ScreenResult {
  text: string;
  isError: boolean;
  /** A screenshot, for an engine that takes images. */
  image?: { data: string; mimeType: "image/png" };
}

export interface ScreenPort {
  /** null when this bot may use its browser now, or why not, in one sentence for the bot. */
  refusal(botId: string): string | null;
  act(botId: string, action: BrowserAction, hooks: ScreenHooks): Promise<ScreenResult>;
  /** The sites the user allowed for this bot. `web_fetch` reads the same list (T52b). */
  sites(botId: string): readonly ApprovedSite[];
  /** Remembers a site the user allowed for this bot. */
  allowSite(botId: string, site: Site, local: boolean): void;
}

const ports = new WeakMap<Runtime, ScreenPort>();

/** Makes the screen manager reachable from the browser tools of this runtime. The daemon calls it. */
export function attachScreenPort(runtime: Runtime, port: ScreenPort): void {
  ports.set(runtime, port);
}

/** The screen manager for this runtime, or null when none is attached. */
export function screenPortOf(runtime: Runtime): ScreenPort | null {
  return ports.get(runtime) ?? null;
}

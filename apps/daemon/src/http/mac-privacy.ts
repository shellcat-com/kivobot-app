import type { Hono } from "hono";
import type { LocalAuth } from "./auth";

// Opens the page of System Settings where the user turns on KivoBot's Calendar helper for
// Calendar or Reminders (T44). It needs the session cookie and the daemon's own Origin, so
// another site cannot open System Settings.
//
// POST /apps/:appId/privacy-settings    appId is calendar or reminders (macOS)

/** The Privacy & Security page for each app the EventKit helper serves. */
export const PRIVACY_PAGES: Readonly<Record<string, string>> = {
  calendar: "x-apple.systempreferences:com.apple.preference.security?Privacy_Calendars",
  reminders: "x-apple.systempreferences:com.apple.preference.security?Privacy_Reminders",
};

export interface MacPrivacyRouteOptions {
  auth: () => LocalAuth | null;
  platform?: string;
  /** Runs `open`. Default: Bun.spawn. */
  open?(args: string[]): Promise<number>;
}

export function mountMacPrivacyRoute(app: Hono, options: MacPrivacyRouteOptions): void {
  const platform = options.platform ?? process.platform;
  const open = options.open ?? spawnOpen;
  app.post("/apps/:appId/privacy-settings", async (c) => {
    const auth = options.auth();
    if (!auth?.sessionOk(c.req.raw) || !auth.originOk(c.req.raw)) {
      return c.json({ ok: false, problem: "unauthorized" }, 401);
    }
    const appId = c.req.param("appId");
    // Own keys only, so a name such as "constructor" finds nothing.
    const page = Object.hasOwn(PRIVACY_PAGES, appId) ? PRIVACY_PAGES[appId] : undefined;
    if (!page || platform !== "darwin") return c.json({ ok: false }, 404);
    const code = await open([page]);
    return c.json({ ok: code === 0 });
  });
}

async function spawnOpen(args: string[]): Promise<number> {
  const proc = Bun.spawn(["/usr/bin/open", ...args], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  });
  return proc.exited;
}

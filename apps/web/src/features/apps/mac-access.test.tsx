// How KivoBot reaches Calendar and Reminders, in the app's details (T44).

import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import type { AppInfo, MacAccess } from "@kivobot/contracts";
import { renderToStaticMarkup } from "react-dom/server";
import { useAppStore } from "../../hooks";
import { emptyState } from "../../state/types";
import { AppDetail } from "./AppDetail";
import { fixtureApps, fixtureAppsCall, resetAppsFixtures } from "./data/fixtures";
import { resetAppsSource } from "./data/source";
import { hasMacAccess, openPrivacySettings } from "./MacAccess";
import { resetAppsLoad } from "./useApps";

const html = (node: React.ReactNode) => renderToStaticMarkup(node);
const appInitial = { ...useAppStore.getInitialState() };

function setApp(patch: Partial<ReturnType<typeof useAppStore.getState>>): void {
  useAppStore.setState(patch);
  Object.assign(useAppStore.getInitialState(), patch);
}

function mac(id: "calendar" | "reminders" | "notes", over: Partial<AppInfo> = {}): AppInfo {
  const name = id === "calendar" ? "Calendar" : id === "reminders" ? "Reminders" : "Notes";
  return {
    id,
    name,
    kind: "mac",
    category: "Productivity",
    summary: `Use ${name}.`,
    availability: "available",
    reason: null,
    state: "not_connected",
    host: null,
    error: null,
    connectedAt: null,
    clientId: null,
    needsClient: false,
    ...over,
  };
}

const helper: MacAccess = { path: "eventkit", fallback: null, denied: false };

beforeEach(() => {
  setApp({ ...emptyState(), connection: "open" });
  resetAppsLoad("ready");
});

afterEach(() => {
  setApp(appInitial);
  resetAppsSource();
  resetAppsFixtures();
});

describe("the path in use", () => {
  test("the helper's path says what it does, and macOS asks about the helper", () => {
    const out = html(<AppDetail app={mac("calendar", { access: helper })} />);
    expect(out).toContain('data-path="eventkit"');
    expect(out).toContain("How KivoBot reaches Calendar");
    expect(out).toContain("Through KivoBot Calendar helper");
    expect(out).toContain("whether KivoBot Calendar helper may use your calendars");
    expect(out).toContain("Privacy &amp; Security, Calendars");
    expect(out).not.toContain("usually Terminal");
    expect(out).not.toContain("macOS automation");
  });

  test("the AppleScript path says why, with the next step", () => {
    const noXcode = html(
      <AppDetail
        app={mac("reminders", {
          access: { path: "applescript", fallback: "no_xcode", denied: false },
        })}
      />,
    );
    expect(noXcode).toContain('data-path="applescript"');
    expect(noXcode).toContain("Through AppleScript. It is slower");
    expect(noXcode).toContain("install Xcode from the App Store, then connect Reminders again");
    // AppleScript asks through the program that started KivoBot.
    expect(noXcode).toContain("usually Terminal");

    const failed = html(
      <AppDetail
        app={mac("calendar", {
          access: { path: "applescript", fallback: "helper_failed", denied: false },
        })}
      />,
    );
    expect(failed).toContain("could not build or start its faster Calendar helper");
  });

  test("other Mac apps keep the automation text", () => {
    const out = html(<AppDetail app={mac("notes")} />);
    expect(out).not.toContain("app-mac-path");
    expect(out).toContain("It controls Notes through macOS automation.");
    expect(hasMacAccess(mac("notes"))).toBe(false);
  });
});

describe("refused", () => {
  test("after a refused Connect: what to turn on, and a button to System Settings", () => {
    const out = html(
      <AppDetail
        app={mac("reminders", {
          state: "error",
          error: "macOS has not let KivoBot's Calendar helper use your reminders.",
          access: { ...helper, denied: true },
        })}
      />,
    );
    expect(out).toContain('data-testid="app-mac-denied"');
    expect(out).toContain("macOS has not let KivoBot use your reminders");
    expect(out).toContain(
      "open Privacy &amp; Security, then Reminders, and turn on KivoBot Calendar helper",
    );
    expect(out).toContain("Then press Connect again.");
    expect(out).toContain("Open System Settings");
    // Neither the prompt notice nor the "Could not connect" line repeats it.
    expect(out).not.toContain('data-testid="app-mac-notice"');
    expect(out).not.toContain("Could not connect");
    expect(out).not.toContain('data-testid="app-broken"');
  });

  test("refused on a connected app: ask the bot again", () => {
    const out = html(
      <AppDetail
        app={mac("calendar", {
          state: "connected",
          connectedAt: "2026-11-23T10:00:00.000Z",
          access: { ...helper, denied: true },
        })}
      />,
    );
    expect(out).toContain("Then ask the bot again.");
  });

  test("the button asks the daemon to open the page", async () => {
    const calls: Array<[string, RequestInit | undefined]> = [];
    const original = globalThis.fetch;
    globalThis.fetch = (async (url: string, init?: RequestInit) => {
      calls.push([url, init]);
      return new Response("{}", { status: 200 });
    }) as typeof fetch;
    try {
      expect(await openPrivacySettings("reminders")).toBe(true);
      globalThis.fetch = (async () =>
        new Response("{}", { status: 404 })) as unknown as typeof fetch;
      expect(await openPrivacySettings("calendar")).toBe(false);
      globalThis.fetch = (async () => {
        throw new Error("offline");
      }) as unknown as typeof fetch;
      expect(await openPrivacySettings("calendar")).toBe(false);
    } finally {
      globalThis.fetch = original;
    }
    expect(calls).toEqual([
      ["/apps/reminders/privacy-settings", { method: "POST", credentials: "same-origin" }],
    ]);
  });
});

describe("fixtures", () => {
  test("Calendar is on the helper, and connecting Reminders is refused", async () => {
    const calendar = fixtureApps().find((a) => a.id === "calendar");
    expect(calendar?.access).toEqual(helper);
    const { app } = await fixtureAppsCall("apps.connect", { appId: "reminders" });
    expect(app.state).toBe("error");
    expect(app.access).toEqual({ ...helper, denied: true });
  });
});

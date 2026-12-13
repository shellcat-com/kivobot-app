import { afterEach, describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import {
  type AppControls,
  appControls,
  type LoginStatus,
  percent,
  setDesktopControlsForTest,
  type UpdateStatus,
} from "../desktop/appControls";
import type { TauriInternals } from "../desktop/index";
import { AboutPane } from "./AboutPane";
import {
  loginRows,
  StartAtLoginCard,
  StartAtLoginIn,
  UpdatesCard,
  UpdatesCardIn,
  updateLine,
  updateRows,
} from "./AppUpdates";
import { GeneralPane } from "./GeneralPane";

// Updates and start at login (T57): only in the Mac app.

const base: UpdateStatus = {
  version: "0.1.0",
  address: true,
  automatic: false,
  state: "idle",
  available: null,
  received: 0,
  total: null,
  error: null,
  checkedAt: null,
  blocked: null,
};

function fakeControls(): AppControls {
  return {
    updates: async () => base,
    check: async () => base,
    install: async () => base,
    restart: async () => {},
    setAutomatic: async () => base,
    login: async () => ({ enabled: false, available: true, reason: null }),
    setLogin: async (on) => ({ enabled: on, available: true, reason: null }),
  };
}

afterEach(() => setDesktopControlsForTest(undefined));

describe("in a browser tab", () => {
  test("neither card shows and search knows no such rows", () => {
    setDesktopControlsForTest(null);
    expect(renderToStaticMarkup(<UpdatesCard />)).toBe("");
    expect(renderToStaticMarkup(<StartAtLoginCard />)).toBe("");
    expect(updateRows(false)).toEqual([]);
    expect(loginRows(false)).toEqual([]);
    expect(renderToStaticMarkup(<AboutPane />)).not.toContain("Check for updates");
    expect(renderToStaticMarkup(<GeneralPane />)).not.toContain("Start at login");
  });

  test("this test run is a browser tab", () => {
    expect(updateRows()).toEqual([]);
  });
});

describe("in the Mac app", () => {
  test("search finds the rows", () => {
    expect(updateRows(true)).toEqual(["Check for updates", "Automatic updates"]);
    expect(loginRows(true)).toEqual(["Start at login"]);
  });

  test("without an update address, both update controls are off and say why", () => {
    const html = renderToStaticMarkup(
      <UpdatesCardIn controls={fakeControls()} initial={{ ...base, address: false }} />,
    );
    expect(html).toContain("no update address");
    expect(html).toContain("Available once KivoBot has an update address");
    expect(html).toMatch(
      /data-testid="update-check"[^>]*aria-disabled="true"|aria-disabled="true"[^>]*data-testid="update-check"/,
    );
    expect(html).toMatch(
      /data-testid="update-automatic"[^>]*disabled=""|disabled=""[^>]*data-testid="update-automatic"/,
    );
  });

  test("the button follows the state: check, download, restart", () => {
    const controls = fakeControls();
    const at = (s: Partial<UpdateStatus>) =>
      renderToStaticMarkup(<UpdatesCardIn controls={controls} initial={{ ...base, ...s }} />);
    expect(at({ state: "upToDate" })).toContain("Check now");
    expect(at({ state: "available", available: "0.1.1" })).toContain("Download and install");
    expect(at({ state: "ready", available: "0.1.1" })).toContain("Restart now");
  });

  test("start at login shows its state, and why it can't be turned on", () => {
    const controls = fakeControls();
    const at = (s: LoginStatus) =>
      renderToStaticMarkup(<StartAtLoginIn controls={controls} initial={s} />);
    expect(at({ enabled: false, available: true, reason: null })).toContain(
      "Opens KivoBot hidden in the Dock",
    );
    const moved = at({ enabled: false, available: false, reason: "translocated" });
    expect(moved).toContain("Move KivoBot to Applications");
    expect(moved).toContain('disabled=""');
    expect(at({ enabled: true, available: true, reason: null })).toContain('aria-checked="true"');
  });
});

describe("updateLine", () => {
  const now = Date.parse("2026-11-24T10:00:00Z");
  test("says where the update is", () => {
    expect(updateLine({ ...base, address: false })).toContain("no update address");
    expect(updateLine({ ...base, blocked: "translocated" })).toContain("temporary copy");
    expect(updateLine(base)).toBe("KivoBot 0.1.0. Not checked yet.");
    expect(updateLine({ ...base, state: "checking" })).toBe("Checking…");
    expect(updateLine({ ...base, state: "upToDate", checkedAt: now - 5 * 60_000 }, now)).toBe(
      "KivoBot 0.1.0 is the latest version. Last checked 5m ago.",
    );
    expect(updateLine({ ...base, state: "available", available: "0.1.1" })).toBe(
      "Version 0.1.1 is ready to download.",
    );
    expect(
      updateLine({ ...base, state: "downloading", available: "0.1.1", received: 45, total: 100 }),
    ).toBe("Downloading version 0.1.1… 45%");
    expect(updateLine({ ...base, state: "downloading", available: "0.1.1" })).toBe(
      "Downloading version 0.1.1…",
    );
    expect(updateLine({ ...base, state: "ready", available: "0.1.1" })).toBe(
      "Version 0.1.1 is installed. Restart KivoBot to use it.",
    );
    expect(updateLine({ ...base, state: "failed", error: "Bad signature." })).toBe(
      "Bad signature.",
    );
  });

  test("percent", () => {
    expect(percent(0, null)).toBeNull();
    expect(percent(50, 200)).toBe("25%");
    expect(percent(300, 200)).toBe("100%");
  });
});

describe("appControls", () => {
  test("each control calls its own app command", async () => {
    const calls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
    const tauri: TauriInternals = {
      invoke: async (cmd, args) => {
        calls.push(args === undefined ? { cmd } : { cmd, args });
        return null;
      },
    };
    const c = appControls(tauri);
    await c.updates();
    await c.check();
    await c.install();
    await c.restart();
    await c.setAutomatic(true);
    await c.login();
    await c.setLogin(false);
    expect(calls).toEqual([
      { cmd: "desktop_updates_status" },
      { cmd: "desktop_updates_check" },
      { cmd: "desktop_updates_install" },
      { cmd: "desktop_updates_restart" },
      { cmd: "desktop_updates_set_automatic", args: { on: true } },
      { cmd: "desktop_login_status" },
      { cmd: "desktop_login_set", args: { on: false } },
    ]);
  });
});

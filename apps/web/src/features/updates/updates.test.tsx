import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import type { RpcMethod, UpdateRow } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { emitLive } from "../../client/live";
import { setSocket } from "../../client/rpc";
import type { KivoSocket } from "../../client/socket";
import { useAppStore } from "../../hooks";
import { emptyState } from "../../state/types";
import { setDesktopControlsForTest } from "../desktop/appControls";
import { shell, useShell } from "../shell/store";
import {
  availableRows,
  checkUpdates,
  followUpdates,
  KIVOBOT_ROW,
  OUTPUT_LINES,
  openUpdates,
  resetUpdates,
  startUpdates,
  useUpdates,
} from "./store";
import { buttonState, checkedText, UpdateList, UpdatesFooter, versionText } from "./UpdateList";
import { UpdatesPane } from "./UpdatesPane";

// T51: the Updates dialog's rows, its states, and the calls behind its buttons.

const html = (node: React.ReactNode) => renderToStaticMarkup(node);

const kivobot: UpdateRow = {
  id: KIVOBOT_ROW,
  label: "KivoBot",
  currentVersion: "0.1.0",
  latestVersion: null,
  method: "none",
  methodLabel: "The Mac app",
  command: null,
  status: "unknown",
  message: "Updates for KivoBot come with the Mac app.",
  canUpdate: false,
};
const opencode: UpdateRow = examples.updateRow;
const claude: UpdateRow = {
  ...opencode,
  id: "claude",
  label: "Claude Code",
  currentVersion: "2.1.4",
  latestVersion: "2.2.0",
  method: "self",
  methodLabel: "Its own updater",
  command: "/Users/dev/.local/bin/claude update",
};

const appInitial = { ...useAppStore.getInitialState() };
const updatesInitial = { ...useUpdates.getInitialState() };
function seedApp(patch: Partial<ReturnType<typeof useAppStore.getState>>): void {
  useAppStore.setState(patch);
  Object.assign(useAppStore.getInitialState(), patch);
}
function seed(patch: Partial<ReturnType<typeof useUpdates.getState>>): void {
  useUpdates.setState(patch);
  Object.assign(useUpdates.getInitialState(), patch);
}

function fakeSocket(answers: Partial<Record<RpcMethod, (p: unknown) => unknown>>) {
  const calls: Array<{ method: string; params: unknown }> = [];
  setSocket({
    request: (method: RpcMethod, params: unknown) => {
      calls.push({ method, params });
      const answer = answers[method];
      if (!answer) return Promise.reject(new Error("no answer"));
      return Promise.resolve().then(() => answer(params));
    },
  } as unknown as KivoSocket);
  return calls;
}

beforeEach(() => {
  resetUpdates();
  Object.assign(useUpdates.getInitialState(), updatesInitial);
  seedApp({ ...emptyState(), connection: "open", ready: true });
  setDesktopControlsForTest(null);
});

afterAll(() => {
  Object.assign(useAppStore.getInitialState(), appInitial);
  useAppStore.setState(appInitial);
  Object.assign(useUpdates.getInitialState(), updatesInitial);
  setDesktopControlsForTest(undefined);
  setSocket(null);
});

describe("row text", () => {
  test("versions read as people expect", () => {
    expect(versionText(opencode)).toBe("1.19.5 → 1.20.0");
    expect(versionText({ ...opencode, status: "up_to_date", latestVersion: "1.19.5" })).toBe(
      "1.19.5 · Up to date",
    );
    expect(versionText({ ...opencode, currentVersion: null })).toBe("Version unknown");
    expect(versionText({ ...opencode, status: "done", currentVersion: "1.20.0" })).toBe("1.20.0");
  });

  test("the button reads Update, Waiting, Updating, Updated, or Try again", () => {
    expect(buttonState(opencode, false)).toBe("update");
    expect(buttonState(opencode, true)).toBe("waiting");
    expect(buttonState({ ...opencode, status: "waiting" }, false)).toBe("waiting");
    expect(buttonState({ ...opencode, status: "running" }, false)).toBe("updating");
    expect(buttonState({ ...opencode, status: "done" }, false)).toBe("updated");
    expect(buttonState({ ...opencode, status: "failed" }, false)).toBe("tryAgain");
    expect(buttonState({ ...opencode, status: "timed_out" }, false)).toBe("tryAgain");
    // No button: up to date, unknown, needs admin, or no way to run it.
    expect(buttonState({ ...opencode, status: "up_to_date" }, false)).toBeNull();
    expect(buttonState({ ...opencode, status: "unknown" }, false)).toBeNull();
    expect(buttonState({ ...opencode, status: "needs_admin", canUpdate: false }, false)).toBeNull();
    expect(buttonState({ ...opencode, canUpdate: false }, false)).toBeNull();
  });

  test("Last checked reads the time", () => {
    const now = new Date("2026-11-24T15:00:00");
    expect(checkedText(new Date("2026-11-24T10:42:00").toISOString(), now)).toMatch(
      /^Last checked 10:42/,
    );
    expect(checkedText(null)).toBe("Not checked yet");
  });

  test("the count leaves out KivoBot's own row", () => {
    expect(availableRows([kivobot, opencode, claude]).map((r) => r.id)).toEqual([
      "opencode",
      "claude",
    ]);
    expect(availableRows(null)).toEqual([]);
  });
});

describe("the list", () => {
  test("loading shows skeleton rows", () => {
    const out = html(<UpdateList />);
    expect(out).toContain("Loading updates");
    expect(out).toContain("kv-skeleton");
  });

  test("offline: the list says why", () => {
    seedApp({ connection: "offline" });
    expect(html(<UpdateList />)).toContain("Updates need KivoBot running.");
  });

  test("KivoBot first, then each program, with versions and method; the browser copy", () => {
    seed({ rows: [kivobot, opencode, claude] });
    const out = html(<UpdateList />);
    expect(out.indexOf("KivoBot")).toBeLessThan(out.indexOf("OpenCode"));
    expect(out.indexOf("OpenCode")).toBeLessThan(out.indexOf("Claude Code"));
    expect(out).toContain("1.19.5 → 1.20.0");
    expect(out).toContain("Installed with npm");
    expect(out).toContain("Its own updater");
    expect(out).toContain("Updates for KivoBot come with the Mac app.");
    expect(out).toContain('aria-label="Update OpenCode"');
  });

  test("everything current says so", () => {
    seed({ rows: [kivobot, { ...opencode, status: "up_to_date", latestVersion: "1.19.5" }] });
    expect(html(<UpdateList />)).toContain("Everything is up to date.");
  });

  test("a running row shows its output; needs admin shows the command to copy", () => {
    seed({
      rows: [
        kivobot,
        { ...opencode, status: "running" },
        {
          ...claude,
          status: "needs_admin",
          canUpdate: false,
          message: "This program is in a folder that needs an administrator. Run this in Terminal:",
        },
      ],
      output: { opencode: ["Downloading 1.20.0"] },
    });
    const out = html(<UpdateList />);
    expect(out).toContain("Downloading 1.20.0");
    expect(out).toContain("Show all output");
    expect(out).toContain("needs an administrator");
    expect(out).toContain("/Users/dev/.local/bin/claude update");
  });

  test("a check that failed says so", () => {
    seed({
      rows: [kivobot, opencode],
      checkError: "Could not check for updates. The package registries did not answer.",
    });
    expect(html(<UpdateList />)).toContain("The package registries did not answer.");
  });

  test("the working question offers three choices", () => {
    seed({
      rows: [kivobot, opencode],
      working: { jobId: "j", ids: ["opencode"], bots: ["a", "b"] },
    });
    const out = html(<UpdateList />);
    expect(out).toContain("2 bots are working. New runs wait until updates finish.");
    expect(out).toContain("Update when they finish");
    expect(out).toContain("Stop them and update");
  });

  test("KivoBot's row in the Mac app uses the app's updater", () => {
    setDesktopControlsForTest({
      updates: async () => ({
        version: "0.1.0",
        address: true,
        automatic: true,
        state: "available",
        available: "0.2.0",
        received: 0,
        total: null,
        error: null,
        checkedAt: null,
        blocked: null,
      }),
      check: async () => {
        throw new Error("unused");
      },
      install: async () => {
        throw new Error("unused");
      },
      restart: async () => {},
      setAutomatic: async () => {
        throw new Error("unused");
      },
      login: async () => ({ enabled: false, available: true, reason: null }),
      setLogin: async () => ({ enabled: false, available: true, reason: null }),
    });
    seed({ rows: [kivobot] });
    // A static render shows the row before the app answers; it no longer shows the browser copy.
    expect(html(<UpdateList />)).not.toContain("Download the newest Mac app");
  });
});

describe("the footer", () => {
  test("Update all counts the rows with an update", () => {
    seed({ rows: [kivobot, opencode, claude], checkedAt: null });
    const out = html(<UpdatesFooter />);
    expect(out).toContain("Update all (2)");
    expect(out).toContain("Not checked yet");
    expect(out).toContain("Check now");
  });

  test("with nothing to update, Update all is disabled and says why", () => {
    seed({ rows: [kivobot, { ...opencode, status: "up_to_date" }] });
    const out = html(<UpdatesFooter />);
    expect(out).toContain('aria-disabled="true"');
    expect(out).toContain("Nothing has an update.");
  });
});

describe("the calls", () => {
  test("Update sends the ids; working bots bring up the question", async () => {
    const calls = fakeSocket({
      "updates.start": () => ({ jobId: "j1", waitingForBots: ["bot-a"] }),
    });
    await startUpdates(["opencode", "claude"]);
    expect(calls).toEqual([
      { method: "updates.start", params: { ids: ["opencode", "claude"], stopRunning: false } },
    ]);
    expect(useUpdates.getState().working).toEqual({
      jobId: "j1",
      ids: ["opencode", "claude"],
      bots: ["bot-a"],
    });
    await startUpdates(["opencode", "claude"], true);
    expect(calls[1]?.params).toEqual({ ids: ["opencode", "claude"], stopRunning: true });
    expect(useUpdates.getState().working).toBeNull();
  });

  test("Check now only checks", async () => {
    const calls = fakeSocket({
      "updates.check": () => ({ rows: [kivobot, opencode], checkedAt: null, jobId: null }),
    });
    await checkUpdates();
    expect(calls.map((c) => c.method)).toEqual(["updates.check"]);
    expect(useUpdates.getState().rows).toHaveLength(2);
  });

  test("live lines go to their row and keep the last 2,000", () => {
    const off = followUpdates();
    for (let i = 0; i < OUTPUT_LINES + 5; i++) {
      emitLive({ type: "updates.output", jobId: "j", rowId: "opencode", line: `line ${i}` });
    }
    const lines = useUpdates.getState().output.opencode ?? [];
    expect(lines).toHaveLength(OUTPUT_LINES);
    expect(lines[0]).toBe("line 5");
    emitLive({
      type: "updates.changed",
      rows: [kivobot, { ...opencode, status: "done" }],
      jobId: null,
    });
    expect(useUpdates.getState().rows?.[1]?.status).toBe("done");
    expect(useUpdates.getState().doneAt.opencode).toBeNumber();
    off();
  });

  test("without a dialog host, opening goes to Settings → Updates", () => {
    useShell.setState({ settingsOpen: false });
    openUpdates("opencode");
    expect(useShell.getState().settingsOpen).toBe(true);
    expect(useShell.getState().settingsSection).toBe("updates");
    expect(useUpdates.getState().focusRow).toBe("opencode");
    shell().closeSettings();
  });
});

describe("Settings → Updates", () => {
  test("the daily switch with its help line, and the rows", () => {
    seedApp({ settings: examples.settings });
    seed({ rows: [kivobot, opencode] });
    const out = html(<UpdatesPane />);
    expect(out).toContain("Check for updates every day");
    expect(out).toContain("KivoBot only checks. It installs nothing until you click Update.");
    expect(out).toContain('data-testid="updates-daily"');
    expect(out).toContain("OpenCode");
  });
});

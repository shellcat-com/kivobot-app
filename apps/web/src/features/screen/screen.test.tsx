import { afterAll, beforeEach, describe, expect, test } from "bun:test";
import type { Bot, ScreenStatus } from "@kivobot/contracts";
import { examples } from "@kivobot/contracts/examples";
import { renderToStaticMarkup } from "react-dom/server";
import { emitLive } from "../../client/live";
import { useAppStore } from "../../hooks";
import { emptyState } from "../../state/types";
import { isSiteCard } from "../chat/logic/siteCard";
import { PanelFrame } from "../panels/PanelFrame";
import { clearPanelTabs, registerPanelTab } from "../panels/store";
import { buttonOf, keyInput, pointOnFrame } from "./input";
import { ScreenTab, ScreenView, type ScreenViewProps } from "./ScreenTab";
import { applyScreenLive, useScreenStore } from "./store";

// The Screen tab (M2, T42) without a browser: a mocked frame stream through the live events,
// the views for each state, the input mapping, and the panel's extra tab.

const html = (node: React.ReactNode) => renderToStaticMarkup(node);
const bot: Bot = { ...examples.bot, id: "kivo", name: "Kivo" };
const open: ScreenStatus = { ...examples.screenStatus, botId: "kivo" };
const closed: ScreenStatus = { ...open, state: "closed", url: null, title: null, openCount: 0 };
const frame = { src: "data:image/jpeg;base64,/9j/", width: 1280, height: 800 };

function view(over: Partial<ScreenViewProps> = {}) {
  return html(
    <ScreenView
      bot={bot}
      status={open}
      frame={frame}
      settingsOn
      readOnly={false}
      busy={null}
      error={null}
      loadError={null}
      {...over}
    />,
  );
}

const initial = { ...useAppStore.getInitialState() };
function seed(screen: boolean) {
  const next = {
    ...emptyState(),
    connection: "open" as never,
    ready: true,
    settings: { ...examples.settings, screen },
    bots: { kivo: bot },
  };
  useAppStore.setState(next);
  Object.assign(useAppStore.getInitialState(), next);
}

beforeEach(() => {
  useScreenStore.setState({ statuses: {}, frames: {} });
  Object.assign(useScreenStore.getInitialState(), { statuses: {}, frames: {} });
  seed(true);
});
afterAll(() => {
  clearPanelTabs();
  Object.assign(useAppStore.getInitialState(), initial);
  useAppStore.setState(initial);
});

describe("the frame stream", () => {
  test("frames and status from live events reach the tab", () => {
    applyScreenLive({ type: "screen.updated", status: open });
    applyScreenLive({ type: "screen.frame", botId: "kivo", data: "AAA", width: 1280, height: 800 });
    applyScreenLive({ type: "screen.frame", botId: "kivo", data: "BBB", width: 1280, height: 800 });
    const s = useScreenStore.getState();
    expect(s.statuses.kivo?.state).toBe("open");
    expect(s.frames.kivo?.src).toBe("data:image/jpeg;base64,BBB");
    Object.assign(useScreenStore.getInitialState(), useScreenStore.getState());
    const out = html(<ScreenTab bot={bot} />);
    expect(out).toContain('data-live="true"');
    expect(out).toContain('src="data:image/jpeg;base64,BBB"');
  });

  test("a closed browser drops its last frame, so nothing old looks live", () => {
    applyScreenLive({ type: "screen.frame", botId: "kivo", data: "AAA", width: 1, height: 1 });
    applyScreenLive({ type: "screen.updated", status: closed });
    expect(useScreenStore.getState().frames.kivo).toBeUndefined();
  });

  test("other live events are ignored", () => {
    emitLive({ type: "terminal.data", terminalId: "t", data: "x" });
    applyScreenLive({ type: "terminal.data", terminalId: "t", data: "x" });
    expect(useScreenStore.getState().statuses).toEqual({});
  });
});

describe("the view", () => {
  test("live: the frame, the page, who has it, Take over as the one primary action", () => {
    const out = view();
    expect(out).toContain('data-testid="screen-frame"');
    expect(out).toContain("Example Domain");
    expect(out).toContain("https://example.com/");
    expect(out).toContain("Kivo is using it");
    expect(out).toContain('data-testid="screen-take-over"');
    expect(out).toContain("Sign in in a window");
    expect(out).toContain("1 of 2 bot browsers open");
    expect(out).toContain("Its sign-ins stay in KivoBot&#x27;s data folder");
    expect(out.match(/bg-accent text-ink-on-fill/g)?.length).toBe(1);
    expect(out).toContain('data-interactive="false"');
  });

  test("taken over: Give back, and the page takes clicks and keys", () => {
    const out = view({ status: { ...open, control: "user" } });
    expect(out).toContain('data-testid="screen-give-back"');
    expect(out).not.toContain('data-testid="screen-take-over"');
    expect(out).toContain('data-interactive="true"');
    expect(out).toContain('role="application"');
    expect(out).toContain('tabindex="0"');
    expect(out).toContain("You have it");
  });

  test("closed, sign-in window, off in Settings, and no Chromium each say so", () => {
    expect(view({ status: closed, frame: null })).toContain(
      "The browser is closed. It opens when Kivo visits a page.",
    );
    const window = view({ status: { ...open, state: "window", control: "user" }, frame: null });
    expect(window).toContain("The sign-in window is open on your Mac.");
    expect(window).toContain('data-testid="screen-close-window"');
    const off = view({ settingsOn: false });
    expect(off).toContain('data-testid="screen-off-in-settings"');
    expect(off).not.toContain('data-testid="screen-take-over"');
    const missing = view({ status: { ...closed, available: false, enabled: false } });
    expect(missing).toContain('data-testid="screen-unavailable"');
    expect(missing).toMatch(
      /data-testid="screen-switch"[^>]*disabled=""|disabled=""[^>]*data-testid="screen-switch"/,
    );
  });

  test("the bot's own switch off: no page, no buttons", () => {
    const out = view({ status: { ...closed, botEnabled: false, enabled: false, sites: [] } });
    expect(out).toContain("Turn on the switch above to let Kivo open pages.");
    expect(out).not.toContain("screen-take-over");
    expect(out).not.toContain("Sites it may visit");
  });

  test("the sites list, each with a named remove button", () => {
    const out = view({ status: { ...open, sites: ["example.com", "127.0.0.1:8080"] } });
    expect(out).toContain("Sites it may visit");
    expect(out).toContain('aria-label="Remove example.com"');
    expect(out).toContain('aria-label="Remove 127.0.0.1:8080"');
    expect(view({ status: { ...open, sites: [] } })).toContain("None yet.");
  });

  test("an error sits next to the buttons, with what to do", () => {
    expect(view({ error: "Take over the browser first." })).toContain(
      "Could not do that. Take over the browser first.",
    );
  });
});

describe("input", () => {
  const box = { left: 100, top: 50, width: 320, height: 200 };
  test("a point is a fraction of the frame; outside it is nothing", () => {
    expect(pointOnFrame(box, 260, 150)).toEqual({ x: 0.5, y: 0.5 });
    expect(pointOnFrame(box, 100, 50)).toEqual({ x: 0, y: 0 });
    expect(pointOnFrame(box, 99, 50)).toBeNull();
    expect(pointOnFrame({ ...box, width: 0 }, 100, 50)).toBeNull();
  });

  const key = (
    k: string,
    mods: Partial<Record<"ctrlKey" | "metaKey" | "altKey" | "shiftKey", boolean>> = {},
  ) =>
    keyInput({ key: k, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods });

  test("characters are text, named keys and chords are key presses, Tab is left alone", () => {
    expect(key("a")).toEqual({ kind: "text", text: "a" });
    expect(key("A", { shiftKey: true })).toEqual({ kind: "text", text: "A" });
    expect(key("Enter")).toEqual({ kind: "key", key: "Enter" });
    expect(key("ArrowDown", { shiftKey: true })).toEqual({ kind: "key", key: "Shift+ArrowDown" });
    expect(key("a", { metaKey: true })).toEqual({ kind: "key", key: "Meta+a" });
    expect(key("Tab")).toBeNull();
    expect(key("Tab", { shiftKey: true })).toBeNull();
    expect(key("Shift")).toBeNull();
    expect(key("AudioVolumeUp")).toBeNull();
  });

  test("mouse buttons", () => {
    expect([0, 1, 2].map(buttonOf)).toEqual(["left", "middle", "right"]);
  });
});

describe("the panel's Screen tab", () => {
  test("shows only while Settings → Browser is on", () => {
    registerPanelTab("screen", {
      label: () => "Screen",
      component: ScreenTab,
      visible: (_bot, settings) => settings?.screen === true,
    });
    const on = html(<PanelFrame botId="kivo" layout="wide" onClose={() => {}} />);
    expect(on).toContain('data-testid="panel-tab-screen"');
    expect(on.match(/role="tab"/g)?.length).toBe(5);
    seed(false);
    const off = html(<PanelFrame botId="kivo" layout="wide" onClose={() => {}} />);
    expect(off).not.toContain("panel-tab-screen");
    expect(off.match(/role="tab"/g)?.length).toBe(4);
  });
});

describe("the site card", () => {
  test("is known by its kind and title", () => {
    const card = { toolKind: "browser" as const, canAlwaysAllow: false };
    expect(isSiteCard({ ...card, title: "Allow example.com for this bot" })).toBe(true);
    expect(isSiteCard({ ...card, title: "Type into a password field on example.com" })).toBe(false);
    expect(
      isSiteCard({ ...card, toolKind: "shell", title: "Allow example.com for this bot" }),
    ).toBe(false);
  });
});

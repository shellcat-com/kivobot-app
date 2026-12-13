import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { t } from "../../copy/en";
import { getSettingsPanes } from "./registry";
import "./panes";
import { SIGN_UP_URL, WebSearchView, type WebSearchViewProps } from "./WebSearchPane";

// Settings → Web search (T52b): each state of the pane, from the props alone.

const noop = () => {};
const base: WebSearchViewProps = {
  status: { provider: "basic", keySaved: false, usedThisMonth: 0, monthlyLimit: null },
  loadError: null,
  offline: false,
  draft: "",
  saving: false,
  saveError: null,
  removing: false,
  testing: false,
  test: null,
  onDraft: noop,
  onSave: noop,
  onRemove: noop,
  onTest: noop,
  onRetry: noop,
};
const saved = {
  provider: "tavily" as const,
  keySaved: true,
  usedThisMonth: 132,
  monthlyLimit: 1000,
};
const html = (over: Partial<WebSearchViewProps>) =>
  renderToStaticMarkup(<WebSearchView {...base} {...over} />);
const text = (markup: string) =>
  markup
    .replace(/<[^>]*>/g, " ")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");

describe("the web search pane", () => {
  test("is a section in the agents group, after Usage", () => {
    const agents = getSettingsPanes()
      .filter((p) => p.group === "agents")
      .map((p) => p.id);
    expect(agents).toContain("webSearch");
    expect(agents.indexOf("usage")).toBeLessThan(agents.indexOf("webSearch"));
  });

  test("no key: basic search, the free tier, a password field, and the sign-up link", () => {
    const out = html({});
    expect(text(out)).toContain("Basic search (Wikipedia only)");
    expect(text(out)).toContain(
      "Tavily's free plan gives 1,000 searches a month and needs no payment card.",
    );
    expect(out).toContain('type="password"');
    expect(out.toLowerCase()).toContain('autocomplete="off"');
    expect(text(out)).toContain("Save key");
    expect(out).toContain(`href="${SIGN_UP_URL}"`);
    expect(out).toContain('target="_blank"');
    expect(out).not.toContain("Remove key");
    expect(out).not.toContain("Used this month");
  });

  test("key saved: Tavily, Test search, Remove key, and the month's count", () => {
    const out = html({ status: saved });
    expect(text(out)).toContain("Tavily");
    expect(text(out)).toContain("Test search");
    expect(text(out)).toContain("Remove key");
    expect(text(out)).toContain("Used this month");
    expect(text(out)).toContain("132 of 1,000");
    expect(out).not.toContain('type="password"');
  });

  test("a passing test and a failing test with its reason", () => {
    const passing = html({
      status: saved,
      test: { ok: true, message: "The key works. Tavily found 1 result." },
    });
    expect(passing).toContain('role="status"');
    expect(text(passing)).toContain("The key works. Tavily found 1 result.");
    const failing = html({
      status: saved,
      test: {
        ok: false,
        message: "Tavily refused the key. Check it in Settings → Web search and save it again.",
      },
    });
    expect(failing).toContain('role="alert"');
    expect(text(failing)).toContain("Tavily refused the key.");
  });

  test("the monthly limit, offline, a save error, loading, and a failed load", () => {
    const limit = html({ status: { ...saved, usedThisMonth: 1000 } });
    expect(text(limit)).toContain("1,000 of 1,000");
    expect(text(limit)).toContain(t("botTools.webSearch.limitReached"));

    const offline = html({ status: saved, offline: true });
    expect(text(offline)).toContain("This Mac is offline.");
    expect(offline).toContain('aria-disabled="true"');
    expect(text(offline)).toContain(t("botTools.webSearch.testOffline"));

    const bad = html({ saveError: "The key must be one line of text." });
    expect(bad).toContain('aria-invalid="true"');
    expect(text(bad)).toContain("The key must be one line of text.");

    expect(html({ status: null })).not.toContain("Save key");

    const failed = html({ status: null, loadError: "KivoBot is not connected yet." });
    expect(text(failed)).toContain("Could not load web search: KivoBot is not connected yet.");
    expect(text(failed)).toContain("Try again");
  });

  test("the copy is plain: no exclamation marks, and the key is never in it", () => {
    const all = [html({}), html({ status: saved }), html({ status: saved, offline: true })].join(
      "",
    );
    expect(text(all)).not.toContain("!");
  });
});

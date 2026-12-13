import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import "./panes";
import { Palette } from "lucide-react";
import { defaultModeOptions, fullAutoRetry, GENERAL_ROWS, GeneralPane } from "./GeneralPane";
import { draftValue } from "./NumberStepper";
import {
  getSettingsPanes,
  panesMatching,
  registerSettingsPane,
  rowMatches,
  sortedPanes,
} from "./registry";
import { RESETTABLE, resetFor } from "./reset";
import { SettingsNav } from "./SettingsDialog";
import { resetThenFocus, SettingsGroupCard, SettingsQuery, SettingsRow } from "./SettingsRow";
import type { useSave } from "./useSave";

const html = (node: React.ReactNode) => renderToStaticMarkup(node);

describe("settings sections (master plan 8.7)", () => {
  test("General, Providers, Diagnostics, and About are registered in their groups", () => {
    const nav = html(
      <SettingsNav
        panes={[
          {
            id: "general",
            group: "app",
            order: 10,
            label: "General",
            icon: Palette,
            rows: [],
            component: () => null,
          },
          {
            id: "providers",
            group: "agents",
            order: 10,
            label: "Providers",
            icon: Palette,
            rows: [],
            component: () => null,
          },
        ]}
        current="providers"
        onPick={() => {}}
      />,
    );
    expect(nav).toContain("App");
    expect(nav).toContain("Agents");
    expect(nav.match(/aria-current="page"/g)?.length).toBe(1);
    expect(nav).toContain('aria-current="page" data-testid="settings-nav-providers"');
    const ids = getSettingsPanes().map((p) => p.id);
    for (const id of ["general", "providers", "diagnostics", "about"]) expect(ids).toContain(id);
  });

  test("a later pane (Appearance, T16) registers itself between General and Providers", () => {
    registerSettingsPane({
      id: "appearance",
      group: "app",
      order: 20,
      label: "Appearance",
      icon: Palette,
      rows: ["Theme"],
      component: () => null,
    });
    const sorted = sortedPanes({
      providers: { id: "providers", group: "agents", order: 10 } as never,
      appearance: { id: "appearance", group: "app", order: 20 } as never,
      general: { id: "general", group: "app", order: 10 } as never,
      about: { id: "about", group: "help", order: 20 } as never,
    });
    expect(sorted.map((p) => p.id)).toEqual(["general", "appearance", "providers", "about"]);
  });
});

describe("the search box filters rows by title", () => {
  test("row matching ignores case and spaces at the ends", () => {
    expect(rowMatches("Time zone", " ZONE ")).toBe(true);
    expect(rowMatches("Time zone", "keep")).toBe(false);
    expect(rowMatches("Anything", "")).toBe(true);
  });

  test("panes without a matching row drop out", () => {
    const list = [
      { id: "general", rows: GENERAL_ROWS },
      { id: "about", rows: ["Version"] },
    ] as never[];
    expect(panesMatching(list, "time").map((p: { id: string }) => p.id)).toEqual(["general"]);
    expect(panesMatching(list, "nothing like this")).toEqual([]);
  });

  test("a row hides when its title does not match; its group hides with it", () => {
    const tree = (q: string) =>
      html(
        <SettingsQuery.Provider value={q}>
          <SettingsGroupCard title="Running">
            <SettingsRow title="Runs at once" help="How many at once">
              <span>2</span>
            </SettingsRow>
            <SettingsRow title="Keep this Mac awake" />
          </SettingsGroupCard>
        </SettingsQuery.Provider>,
      );
    expect(tree("")).toContain("Keep this Mac awake");
    const filtered = tree("runs");
    expect(filtered).toContain("Runs at once");
    expect(filtered).not.toContain("Keep this Mac awake");
    expect(tree("zzz")).not.toContain('data-settings-row=""');
  });
});

describe("General", () => {
  test("every row of the packet is there, each with one line of help", () => {
    const out = html(<GeneralPane />);
    for (const title of GENERAL_ROWS) expect(out).toContain(title);
    expect(out).toContain("Allow Full auto");
    expect(out).toContain("runs commands and changes files with no questions");
  });

  test("Retry never turns Full auto on without the confirm", () => {
    expect(fullAutoRetry({ fullAutoAllowed: true })).toBe("confirm");
    expect(fullAutoRetry({ fullAutoAllowed: false })).toBe("retry");
    expect(fullAutoRetry(null)).toBe("retry");
  });

  test("an empty number box means no change, not the minimum", () => {
    expect(draftValue("", 5, 1, 10)).toBe(5);
    expect(draftValue("  ", 5, 1, 10)).toBe(5);
    expect(draftValue("7", 5, 1, 10)).toBe(7);
    expect(draftValue("0", 5, 1, 10)).toBe(1);
    expect(draftValue("99", 5, 1, 10)).toBe(10);
  });

  test("Full auto is never the default mode for new bots", () => {
    const full = defaultModeOptions().find((o) => o.value === "full_auto");
    expect(full?.disabled).toBe(true);
    expect(
      defaultModeOptions()
        .filter((o) => !o.disabled)
        .map((o) => o.value),
    ).toEqual(["read_only", "ask", "auto_edit"]);
  });
});

describe("reset to default (T28)", () => {
  const row = (changed: boolean) =>
    html(
      <SettingsRow title="Time limit for a run" changed={changed} onReset={() => {}}>
        <span>45</span>
      </SettingsRow>,
    );

  test("the reset icon shows only while the value differs from its default", () => {
    expect(row(false)).not.toContain("settings-row-reset");
    expect(row(true)).toContain("settings-row-reset");
    expect(row(true)).toContain('aria-label="Reset Time limit for a run"');
  });

  test("a row is changed only when its saved value is not the default, and never offline", () => {
    const saver = (patch: Record<string, unknown>, readOnly = false) => {
      const saved: unknown[] = [];
      const s = {
        settings: { ...RESETTABLE, ...patch },
        readOnly,
        save: async (p: unknown) => {
          saved.push(p);
          return true;
        },
      } as unknown as ReturnType<typeof useSave>;
      return { s, saved };
    };
    expect(resetFor(saver({}).s, "runTimeoutMinutes").changed).toBe(false);
    const { s, saved } = saver({ runTimeoutMinutes: 45 });
    const reset = resetFor(s, "runTimeoutMinutes");
    expect(reset.changed).toBe(true);
    reset.onReset();
    expect(saved).toEqual([{ runTimeoutMinutes: RESETTABLE.runTimeoutMinutes }]);
    expect(resetFor(saver({ keepAwake: false }, true).s, "keepAwake").changed).toBe(false);
  });

  test("after a reset, focus moves to the row's control, since the reset button goes away", () => {
    const log: string[] = [];
    type Control = Parameters<typeof resetThenFocus>[1];
    const el = (focusable: boolean, inner: Control = null) =>
      ({
        matches: () => focusable,
        focus: () => void log.push(focusable ? "control" : "wrapper"),
        querySelector: () => inner,
      }) as unknown as Control;
    const reset = () => void log.push("reset");

    resetThenFocus(reset, el(true));
    expect(log).toEqual(["reset", "control"]);

    // A control that is a group (not focusable itself): focus goes to its first field.
    log.length = 0;
    resetThenFocus(reset, el(false, el(true)));
    expect(log).toEqual(["reset", "control"]);

    // No control in the page: the reset still happens.
    log.length = 0;
    resetThenFocus(reset, null);
    expect(log).toEqual(["reset"]);
  });

  test("the reset button and the control share the row, so the control's id is findable", () => {
    const markup = html(
      <SettingsRow title="Time limit for a run" changed onReset={() => {}}>
        {({ controlId }) => <input id={controlId} />}
      </SettingsRow>,
    );
    const forId = /<label for="([^"]+)"/.exec(markup)?.[1];
    expect(forId).toBeTruthy();
    expect(markup).toContain(`<input id="${forId}"`);
  });

  test("the defaults are the ones master plan 4.5 and 8.7 name", () => {
    expect(RESETTABLE).toEqual({
      keepAwake: true,
      runTimeoutMinutes: 30,
      routineTimeoutMinutes: 15,
      idleEngineSeconds: 120,
      defaultPermissionMode: "ask",
      providerCheckSeconds: 300,
    });
  });
});

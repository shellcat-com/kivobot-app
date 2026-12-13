import { describe, expect, test } from "bun:test";
import { deriveTheme, THEMES } from "@kivobot/ui";
import {
  draftColors,
  draftFrom,
  failing,
  fixDraft,
  nearestToken,
  newDraft,
  parseCssColor,
  resetToken,
  setScheme,
  setToken,
  toSave,
} from "./editorModel";

describe("the theme editor's draft", () => {
  test("a new theme starts from the look on screen and derives the rest", () => {
    const d = newDraft("dark", THEMES.moss.dark);
    expect(d.base).toEqual({ bg: THEMES.moss.dark.bg, accent: THEMES.moss.dark.accent });
    expect(draftColors(d)).toEqual(
      deriveTheme({ bg: THEMES.moss.dark.bg, accent: THEMES.moss.dark.accent, scheme: "dark" }),
    );
  });

  test("Background and Accent re-derive what nobody changed; a changed token stays", () => {
    let d = newDraft("dark", THEMES.kivo.dark);
    d = setToken(d, "text-faint", "#a0a0a0");
    d = setToken(d, "bg", "#0a0a0a");
    const colors = draftColors(d);
    expect(colors.bg).toBe("#0a0a0a");
    expect(colors["text-faint"]).toBe("#a0a0a0");
    expect(colors["surface-1"]).toBe(
      deriveTheme({ bg: "#0a0a0a", accent: THEMES.kivo.dark.accent, scheme: "dark" })["surface-1"],
    );
    expect(draftColors(resetToken(d, "text-faint"))["text-faint"]).not.toBe("#a0a0a0");
    // Not a colour: nothing changes.
    expect(setToken(d, "accent", "blue")).toBe(d);
  });

  test("switching the look swaps a window colour that does not fit and drops changes", () => {
    let d = newDraft("dark", THEMES.kivo.dark);
    d = setToken(d, "text", "#ffffff");
    const light = setScheme(d, "light");
    expect(light.scheme).toBe("light");
    expect(light.base.bg).toBe("#f7f5f0");
    expect(light.overrides).toEqual({});
  });

  test("Fix makes a failing draft easy to read and keeps the rest", () => {
    let d = newDraft("dark", THEMES.kivo.dark);
    d = setToken(d, "accent", "#1d2a55");
    expect(failing(d).length).toBeGreaterThan(0);
    const fixed = fixDraft(d);
    expect(failing(fixed)).toEqual([]);
    expect(fixed.base.bg).toBe(d.base.bg);
    expect(fixed.base.accent).not.toBe("#1d2a55");
  });

  test("a whole theme keeps its own colours as changes", () => {
    const colors = { ...THEMES.paper.light, text: "#101010" };
    const d = draftFrom(
      { name: "Mine", scheme: "light", colors, css: "", source: { kind: "imported" } },
      { id: null, mode: "add" },
    );
    expect(draftColors(d)).toEqual(colors);
  });

  test("save needs a name and CSS that can be used", () => {
    const d = newDraft("dark", THEMES.kivo.dark);
    expect(toSave(d)).toEqual({ ok: false, error: "name" });
    expect(toSave({ ...d, name: "X", css: "} body {" })).toMatchObject({ ok: false, error: "css" });
    const ok = toSave({ ...d, name: "  Harbour  ", id: "01A" });
    expect(ok).toMatchObject({ ok: true, draft: { id: "01A", name: "Harbour", scheme: "dark" } });
  });

  test("pick from the screen finds the closest token", () => {
    const colors = THEMES.kivo.dark;
    const rgb = (hex: string): [number, number, number] => [
      Number.parseInt(hex.slice(1, 3), 16),
      Number.parseInt(hex.slice(3, 5), 16),
      Number.parseInt(hex.slice(5, 7), 16),
    ];
    expect(nearestToken(colors, rgb(colors.bg))).toBe("bg");
    expect(nearestToken(colors, rgb(colors.accent))).toBe("accent");
    expect(nearestToken(colors, [255, 0, 255])).toBeNull();
    expect(parseCssColor("rgb(19, 26, 36)")).toEqual([19, 26, 36]);
    expect(parseCssColor("rgba(0, 0, 0, 0)")).toBeNull();
    expect(parseCssColor("color(srgb 1 0 0.5)")).toEqual([255, 0, 127.5]);
  });
});

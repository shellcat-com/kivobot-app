import { beforeEach, describe, expect, test } from "bun:test";
import type { Settings } from "@kivobot/contracts";
import { DEFAULT_APPEARANCE, THEME_IDS, THEMES } from "@kivobot/ui";
import { renderToStaticMarkup } from "react-dom/server";
import { copy } from "../../copy/en";
import { useAppStore } from "../../state/store";
import "../settings/panes";
import "./register";
import { getSettingsPanes } from "../settings/registry";
import { SettingsQuery } from "../settings/SettingsRow";
import { AppearancePane } from "./AppearancePane";
import { COLOR_SCHEMES, ColorSchemePicker } from "./ColorSchemePicker";
import { ContrastSlider, contrastChanged, fromPercent, toPercent } from "./ContrastSlider";
import { FontPreviews } from "./FontPreviews";
import { fontOptions, sizeOptions, sizeRange, stackFor } from "./fonts";
import { moveIndex } from "./roving";
import { ThemeCard } from "./ThemeCard";
import { ThemesSection, themeEntries } from "./ThemeGrid";

const html = (node: React.ReactNode) => renderToStaticMarkup(node);

function setSaved(appearance: Partial<Settings["appearance"]>, animateAvatars = true) {
  useAppStore.setState({
    connection: "open",
    settings: {
      animateAvatars,
      appearance: { ...DEFAULT_APPEARANCE, ...appearance },
    } as Settings,
  });
}

/** The opening tags of the elements with a role. */
function withRole(markup: string, role: string): string[] {
  return markup.match(new RegExp(`<[^>]*role="${role}"[^>]*>`, "g")) ?? [];
}

beforeEach(() => setSaved({}));

describe("the Appearance pane is registered in Settings", () => {
  test("in the App group, after General, with its rows searchable", () => {
    const panes = getSettingsPanes();
    const ids = panes.map((p) => p.id);
    const pane = panes.find((p) => p.id === "appearance");
    expect(pane?.group).toBe("app");
    expect(pane?.label).toBe("Appearance");
    expect(ids.indexOf("appearance")).toBe(ids.indexOf("general") + 1);
    for (const row of ["Colour scheme", "Themes", "Contrast", "Chat width", "Code font"]) {
      expect(pane?.rows).toContain(row);
    }
  });
});

describe("ColorSchemePicker", () => {
  test("three cards in a radio group, the chosen one checked and in the tab order", () => {
    const markup = html(
      <ColorSchemePicker
        value="light"
        lightRef="kivo"
        darkRef="kivo"
        labelId="l"
        onChange={() => {}}
      />,
    );
    expect(markup).toContain('role="radiogroup" aria-labelledby="l"');
    const radios = withRole(markup, "radio");
    expect(radios.length).toBe(3);
    expect(COLOR_SCHEMES).toEqual(["system", "light", "dark"]);
    const checked = radios.filter((r) => r.includes('aria-checked="true"'));
    expect(checked.length).toBe(1);
    expect(checked[0]).toContain('data-testid="scheme-light"');
    expect(checked[0]).toContain('tabindex="0"');
    expect(radios.filter((r) => r.includes('tabindex="-1"')).length).toBe(2);
    for (const word of ["System", "Light", "Dark"]) expect(markup).toContain(word);
  });

  test("each preview is drawn from the theme's tokens, System shows both looks", () => {
    const markup = html(
      <ColorSchemePicker
        value="system"
        lightRef="moss"
        darkRef="canyon"
        labelId="l"
        onChange={() => {}}
      />,
    );
    expect(markup).not.toContain("<img");
    expect(markup).toContain(`--p-bg:${THEMES.moss.light.bg}`);
    expect(markup).toContain(`--p-bg:${THEMES.canyon.dark.bg}`);
    expect(markup.match(/data-preview-scheme="light"/g)?.length).toBe(2);
    expect(markup.match(/data-preview-scheme="dark"/g)?.length).toBe(2);
  });
});

describe("Themes", () => {
  const noop = () => {};
  const look = (lightThemeId: string, darkThemeId: string) => ({
    appearance: { ...DEFAULT_APPEARANCE, lightThemeId, darkThemeId },
    animateAvatars: true,
    status: "idle" as const,
    error: null,
    change: noop,
    set: noop,
    retry: noop,
    reset: noop,
  });

  test("six built-in themes, each with a light and a dark swatch button named for its look", () => {
    const markup = html(<ThemesSection look={look("moss", "canyon")} labelId="t" />);
    for (const id of THEME_IDS) {
      expect(markup).toContain(`aria-label="${THEMES[id].name}, light look`);
      expect(markup).toContain(`aria-label="${THEMES[id].name}, dark look`);
      expect(markup).toContain(`data-testid="swatch-${id}-light"`);
      expect(markup).toContain(`data-testid="swatch-${id}-dark"`);
    }
    // In use: Moss for light, Canyon for dark. Pressed, and named so, not by colour alone.
    const pressed = (markup.match(/<button[^>]*aria-pressed="true"[^>]*>/g) ?? []).join("\n");
    expect(pressed).toContain('data-testid="swatch-moss-light"');
    expect(pressed).toContain('data-testid="swatch-canyon-dark"');
    expect(pressed).toContain("In use for light");
    expect(pressed).toContain("In use for dark");
    expect(markup.match(/aria-pressed="true"/g)?.length).toBe(2);
    expect(markup.match(/lucide-sun/g)?.length).toBe(1);
    expect(markup.match(/lucide-moon/g)?.length).toBe(1);
    // Create and Add sit above the grid; the name uses a theme for both looks.
    expect(markup).toContain("New theme");
    expect(markup).toContain("Import theme");
    expect(markup).toContain('aria-label="Use Moss for both looks"');
    expect(markup).toContain('aria-label="Make a copy of Moss"');
  });

  test("a custom theme has one swatch and Copy, Edit, Export, Delete", () => {
    const theme = {
      id: "01MINE",
      name: "Harbour",
      scheme: "dark" as const,
      colors: THEMES.kivo.dark,
      css: "",
      source: { kind: "created" as const },
      createdAt: "2026-11-23T10:00:00.000Z",
      updatedAt: "2026-11-23T10:00:00.000Z",
    };
    const entries = themeEntries({ [theme.id]: theme });
    expect(entries.map((e) => e.ref)).toEqual([...THEME_IDS, "custom-01MINE"]);
    const entry = entries.at(-1);
    if (!entry) throw new Error("missing");
    const markup = html(
      <ThemeCard
        entry={entry}
        lightRef="kivo"
        darkRef="custom-01MINE"
        onPick={noop}
        onUseAll={noop}
        onCopy={noop}
        onEdit={noop}
        onExport={noop}
        onDelete={noop}
      />,
    );
    expect(markup).toContain('aria-label="Harbour, dark look. In use for dark"');
    expect(markup).not.toContain("light look");
    expect(markup).toContain('aria-label="Use Harbour for the dark look"');
    for (const action of ["Make a copy of", "Edit", "Export", "Delete"]) {
      expect(markup).toContain(`aria-label="${action} Harbour"`);
    }
  });

  test("arrow keys move through the grid, Home and End jump", () => {
    // Six cards in three columns.
    expect(moveIndex("ArrowRight", 0, 6, 3)).toBe(1);
    expect(moveIndex("ArrowRight", 5, 6, 3)).toBe(0);
    expect(moveIndex("ArrowLeft", 0, 6, 3)).toBe(5);
    expect(moveIndex("ArrowDown", 1, 6, 3)).toBe(4);
    expect(moveIndex("ArrowDown", 4, 6, 3)).toBe(4);
    expect(moveIndex("ArrowUp", 4, 6, 3)).toBe(1);
    expect(moveIndex("ArrowUp", 1, 6, 3)).toBe(1);
    expect(moveIndex("Home", 4, 6, 3)).toBe(0);
    expect(moveIndex("End", 0, 6, 3)).toBe(5);
    // Space and Enter choose; they do not move.
    expect(moveIndex(" ", 2, 6, 3)).toBeNull();
    expect(moveIndex("Enter", 2, 6, 3)).toBeNull();
  });

  test("in a single row, Down and Up act as next and previous, and wrap", () => {
    // The three scheme cards side by side.
    expect(moveIndex("ArrowDown", 0, 3, 3)).toBe(1);
    expect(moveIndex("ArrowDown", 2, 3, 3)).toBe(0);
    expect(moveIndex("ArrowUp", 1, 3, 3)).toBe(0);
    expect(moveIndex("ArrowUp", 0, 3, 3)).toBe(2);
    // More columns than cards is still one row.
    expect(moveIndex("ArrowDown", 1, 3, 6)).toBe(2);
    // One card: every arrow stays on it.
    expect(moveIndex("ArrowDown", 0, 1, 1)).toBe(0);
    expect(moveIndex("ArrowUp", 0, 1, 1)).toBe(0);
  });
});

describe("ContrastSlider", () => {
  test("80 % to 150 % in steps of 5, announced as a percent", () => {
    const markup = html(<ContrastSlider value={1.3} label="Contrast" onChange={() => {}} />);
    expect(markup).toContain('aria-valuetext="130%"');
    expect(markup).toContain('aria-valuemin="80"');
    expect(markup).toContain('aria-valuemax="150"');
    expect(markup).toContain(">130%</output>");
  });

  test("the row's reset shows only away from 100 %", () => {
    expect(contrastChanged(1)).toBe(false);
    expect(contrastChanged(1.02)).toBe(false);
    expect(contrastChanged(1.2)).toBe(true);
    setSaved({ contrast: 1.2 });
    expect(html(<AppearancePane />)).toContain('aria-label="Reset Contrast"');
    setSaved({ contrast: 1 });
    expect(html(<AppearancePane />)).not.toContain('aria-label="Reset Contrast"');
  });

  test("percent and stored value convert without float noise", () => {
    expect(toPercent(1.15)).toBe(115);
    expect(toPercent(0.5)).toBe(80);
    expect(toPercent(2)).toBe(150);
    expect(toPercent(1.13)).toBe(115);
    expect(toPercent(Number.NaN)).toBe(100);
    expect(fromPercent(115)).toBe(1.15);
    expect(fromPercent(80)).toBe(0.8);
  });
});

describe("fonts (master plan 8.7)", () => {
  test("the fonts offered are the Mac's own, and every one falls back to the system font", () => {
    expect(fontOptions("interface", "system").map((o) => o.label)).toEqual([
      "System",
      "SF Pro",
      "Helvetica Neue",
      "Avenir Next",
      "Georgia",
    ]);
    expect(fontOptions("code", "system").map((o) => o.label)).toEqual([
      "System",
      "SF Mono",
      "Menlo",
      "Monaco",
      "Courier New",
    ]);
    for (const kind of ["interface", "prompt", "code"] as const) {
      const system = stackFor(kind, "system");
      for (const { value } of fontOptions(kind, "system")) {
        expect(stackFor(kind, value).endsWith(system)).toBe(true);
      }
    }
    // A font saved elsewhere still shows, and still falls back.
    expect(fontOptions("code", "Fira Code").map((o) => o.value)).toContain("Fira Code");
    expect(stackFor("code", "Fira Code")).toStartWith('"Fira Code", ');
  });

  test("sizes fit both the settings schema and what the app draws", () => {
    expect(sizeRange("interface")).toEqual({ min: 13, max: 18 });
    expect(sizeRange("prompt")).toEqual({ min: 12, max: 20 });
    expect(sizeRange("code")).toEqual({ min: 12, max: 20 });
    expect(sizeOptions("code", 13).map((o) => o.label)[0]).toBe("12 px");
    expect(sizeOptions("interface", 14).length).toBe(6);
  });

  test("the previews use the interface, prompt, and code tokens, and the diff has signs", () => {
    const markup = html(<FontPreviews />);
    expect(markup).toContain('data-testid="preview-message"');
    expect(markup).toMatch(/class="[^"]*font-ui[^"]*text-body/);
    expect(markup).toMatch(/class="[^"]*font-prompt[^"]*text-prompt/);
    expect(markup).toMatch(/class="[^"]*font-code[^"]*text-code/);
    expect(markup).toContain("[white-space:var(--code-white-space,pre)]");
    expect(markup).toContain("Added");
    expect(markup).toContain("Removed");
  });
});

describe("AppearancePane", () => {
  test("shows the saved look in every control", () => {
    setSaved({
      colorScheme: "light",
      lightThemeId: "orchid",
      darkThemeId: "paper",
      contrast: 1.2,
      chatWidth: "wide",
    });
    const markup = html(<AppearancePane />);
    expect(markup).toContain('data-testid="appearance-pane"');
    expect(withRole(markup, "radiogroup").length).toBe(1);
    const checked = withRole(markup, "radio").filter((r) => r.includes('aria-checked="true"'));
    expect(checked.map((r) => /data-testid="([^"]+)"/.exec(r)?.[1])).toEqual(["scheme-light"]);
    const pressed = markup.match(
      /data-testid="swatch-[^"]+"[^>]*aria-pressed="true"|aria-pressed="true"[^>]*data-testid="swatch-[^"]+"/g,
    );
    expect(pressed?.join(" ")).toContain("swatch-orchid-light");
    expect(pressed?.join(" ")).toContain("swatch-paper-dark");
    expect(markup).toContain('aria-valuetext="120%"');
    for (const row of ["Interface font", "Prompt font", "Code font", "Word wrap"]) {
      expect(markup).toContain(row);
    }
    expect(markup).toContain("Animate avatars");
    expect(markup).toContain("Reset…");
  });

  test("Animate avatars follows settings.animateAvatars", () => {
    setSaved({}, false);
    const markup = html(<AppearancePane />);
    const switches = withRole(markup, "switch");
    expect(switches.some((s) => s.includes('aria-checked="false"'))).toBe(true);
  });

  test("the settings search hides what does not match", () => {
    const search = (q: string) =>
      html(
        <SettingsQuery.Provider value={q}>
          <AppearancePane />
        </SettingsQuery.Provider>,
      );
    const contrast = search("contrast");
    expect(contrast).toContain("Contrast");
    expect(contrast).not.toContain('role="radiogroup"');
    expect(contrast).not.toContain("Code font");
    const themes = search("themes");
    expect(withRole(themes, "radiogroup").length).toBe(0);
    expect(themes).toContain('data-testid="theme-grid"');
    expect(themes).not.toContain("Code font");
  });

  test("nothing in the pane animates a colour, so a theme change has no transition", () => {
    const markup = html(<AppearancePane />);
    // The switch thumb slides (position only), which section 9 allows.
    expect(markup).not.toMatch(/transition-(colors|all|shadow)|transition-\[(?!translate\])/);
  });
});

describe("copy", () => {
  test("no theme name or wording is taken from the reference screenshots", () => {
    const words = JSON.stringify(copy.appearance) + THEME_IDS.map((id) => THEMES[id].name);
    for (const taken of [
      "T3 Code",
      "T3 Chat",
      "Grove",
      "Ocean",
      "Iris",
      "Glass opacity",
      "Adjust the contrast of colors",
      "Everything outside code blocks",
      "Only the box you write prompts in",
      "Set how wide messages",
      "Code blocks, diffs, and file previews",
      "Create theme",
      "Add theme",
      "Add a theme",
      "Theme JSON",
      "Theme file",
      "Choose files",
      "Two colors, rest derived",
      "Find open-source themes",
      "Inspect",
    ]) {
      expect(words).not.toContain(taken);
    }
  });
});

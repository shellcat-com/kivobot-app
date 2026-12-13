import { describe, expect, test } from "bun:test";
import { appearanceProperties, DEFAULT_APPEARANCE } from "./appearance.ts";
import { contrast, luminance } from "./color.ts";
import {
  customIdOf,
  customRef,
  deriveTheme,
  exportFileName,
  failingPairs,
  fixReadability,
  fromVsCodeTheme,
  normalizeHex,
  parseJsonc,
  parseThemeText,
  sanitizeThemeCss,
  scopedThemeCss,
  setCustomThemes,
  toKivoThemeFile,
} from "./custom.ts";
import { BASE_TOKENS } from "./data.ts";

describe("a theme from two colours", () => {
  const cases = [
    { bg: "#0b0f14", accent: "#7aa2f7", scheme: "dark" as const },
    { bg: "#1e1e2e", accent: "#cba6f7", scheme: "dark" as const },
    { bg: "#000000", accent: "#346bf1", scheme: "dark" as const },
    { bg: "#2b1d14", accent: "#f2a65a", scheme: "dark" as const },
    { bg: "#fbf7ef", accent: "#2457c5", scheme: "light" as const },
    { bg: "#ffffff", accent: "#0f7f80", scheme: "light" as const },
    { bg: "#eef3ea", accent: "#2f7a3d", scheme: "light" as const },
  ];

  for (const c of cases) {
    test(`${c.scheme} ${c.bg} with ${c.accent}: every token, all hex, text reads`, () => {
      const set = deriveTheme(c);
      expect(Object.keys(set).sort()).toEqual([...BASE_TOKENS].sort());
      for (const value of Object.values(set)) expect(value).toMatch(/^#[0-9a-f]{6}$/);
      expect(set.bg).toBe(c.bg);
      expect(set.accent).toBe(c.accent);
      const textPairs = failingPairs(set, c.scheme).filter((p) =>
        ["text", "text-muted", "text-faint", "success", "warning", "danger"].includes(p.fg),
      );
      expect(textPairs.map((p) => `${p.fg} on ${p.bg}`)).toEqual([]);
    });
  }

  test("dark surfaces step lighter, light ones step darker behind the panel", () => {
    const dark = deriveTheme({ bg: "#101418", accent: "#5fd0cf", scheme: "dark" });
    expect(luminance(dark["surface-1"])).toBeGreaterThan(luminance(dark.bg));
    expect(luminance(dark["surface-2"])).toBeGreaterThan(luminance(dark["surface-1"]));
    expect(luminance(dark["surface-3"])).toBeGreaterThan(luminance(dark["surface-2"]));
    const light = deriveTheme({ bg: "#f2f2f0", accent: "#0f7f80", scheme: "light" });
    expect(luminance(light["surface-1"])).toBeGreaterThan(luminance(light.bg));
    expect(luminance(light["surface-2"])).toBeLessThan(luminance(light.bg));
    expect(luminance(light["surface-3"])).toBeLessThan(luminance(light["surface-2"]));
  });

  test("a bad colour falls back instead of throwing", () => {
    const set = deriveTheme({ bg: "nope", accent: "#12", scheme: "dark" });
    expect(set.bg).toMatch(/^#[0-9a-f]{6}$/);
    expect(set.accent).toMatch(/^#[0-9a-f]{6}$/);
  });
});

describe("the readability check and Fix", () => {
  test("a dim accent on a dark window fails, and Fix makes every pair pass", () => {
    const set = deriveTheme({ bg: "#111111", accent: "#202a60", scheme: "dark" });
    const before = failingPairs(set, "dark");
    expect(before.some((p) => p.fg === "accent" || p.bg === "accent")).toBe(true);
    const fixed = fixReadability(set, "dark");
    expect(failingPairs(fixed, "dark")).toEqual([]);
    // Only what failed moved.
    expect(fixed.bg).toBe(set.bg);
    expect(fixed.text).toBe(set.text);
    expect(fixed.accent).not.toBe(set.accent);
  });

  test("a pale accent on a light window is darkened just enough", () => {
    const set = deriveTheme({ bg: "#ffffff", accent: "#9fd8ff", scheme: "light" });
    expect(failingPairs(set, "light").length).toBeGreaterThan(0);
    const fixed = fixReadability(set, "light");
    expect(failingPairs(fixed, "light")).toEqual([]);
    expect(luminance(fixed.accent)).toBeLessThan(luminance(set.accent));
    expect(contrast(fixed.accent, fixed.bg)).toBeLessThan(6);
  });

  test("faint text that is too faint is fixed", () => {
    const set = { ...deriveTheme({ bg: "#14161a", accent: "#5fd0cf", scheme: "dark" }) };
    set["text-faint"] = "#30343a";
    expect(failingPairs(set, "dark").some((p) => p.fg === "text-faint")).toBe(true);
    expect(failingPairs(fixReadability(set, "dark"), "dark")).toEqual([]);
  });
});

describe("VS Code themes", () => {
  const nordLike = {
    name: "Nordish",
    type: "dark",
    colors: {
      "editor.background": "#2e3440",
      "sideBar.background": "#2e3440",
      "editorWidget.background": "#3b4252",
      "input.background": "#3b4252",
      "panel.border": "#3b4252",
      "editor.foreground": "#d8dee9",
      descriptionForeground: "#d8dee9e6",
      focusBorder: "#88c0d0",
      "editorError.foreground": "#bf616a",
    },
    tokenColors: [],
  };

  test("maps the keys and derives the rest", () => {
    const t = fromVsCodeTheme(nordLike, "x");
    expect(t.name).toBe("Nordish");
    expect(t.scheme).toBe("dark");
    expect(t.colors.bg).toBe("#2e3440");
    expect(t.colors["surface-1"]).toBe("#2e3440");
    expect(t.colors["surface-2"]).toBe("#3b4252");
    expect(t.colors.text).toBe("#d8dee9");
    expect(t.colors.accent).toBe("#88c0d0");
    expect(t.colors.danger).toBe("#bf616a");
    // Alpha is laid over the window.
    expect(t.colors["text-muted"]).not.toBe("#d8dee9");
    expect(t.colors["text-muted"]).toMatch(/^#[0-9a-f]{6}$/);
    // No warning key: derived, and it reads.
    expect(contrast(t.colors.warning, t.colors.bg)).toBeGreaterThanOrEqual(4.5);
  });

  test("a focusBorder that barely shows gives way to button.background", () => {
    const t = fromVsCodeTheme(
      {
        type: "dark",
        colors: {
          "editor.background": "#2e3440",
          focusBorder: "#3b4252",
          "button.background": "#88c0d0ee",
        },
      },
      "Nordish",
    );
    expect(t.colors.accent).not.toBe("#3b4252");
    expect(contrast(t.colors.accent, "#2e3440")).toBeGreaterThan(2.2);
  });

  test("button.background is the accent when there is no focusBorder", () => {
    const t = fromVsCodeTheme(
      { colors: { "editor.background": "#ffffff", "button.background": "#007acc" } },
      "Plain",
    );
    expect(t.scheme).toBe("light");
    expect(t.colors.accent).toBe("#007acc");
    expect(t.name).toBe("Plain");
  });

  test("a theme file with comments and trailing commas parses", () => {
    const text = `// Monokai-ish
{
  "name": "Commented", /* inline */
  "type": "dark",
  "colors": {
    "editor.background": "#272822", // the window
    "focusBorder": "#f92672",
  },
  "tokenColors": [ { "scope": "a//b", "settings": { "foreground": "#ffffff" } }, ],
}`;
    const parsed = parseThemeText(text);
    expect(parsed.kind).toBe("vscode");
    expect(parsed.name).toBe("Commented");
    expect(parsed.colors.bg).toBe("#272822");
    expect(parsed.colors.accent).toBe("#f92672");
  });

  test("JSONC keeps // and commas that sit inside strings", () => {
    expect(parseJsonc('{"a": "x//y", "b": ",}" ,}')).toEqual({ a: "x//y", b: ",}" });
  });

  test("something that is not a theme says so", () => {
    expect(() => parseThemeText('{"hello": 1}')).toThrow("This file is not a theme.");
    expect(() => parseThemeText("not json")).toThrow(/not valid JSON/);
    expect(() => parseThemeText("[1,2]")).toThrow("This file is not a theme.");
  });
});

describe("KivoBot theme files", () => {
  test("export and import give back the same theme", () => {
    const colors = deriveTheme({ bg: "#141210", accent: "#e0a060", scheme: "dark" });
    const text = toKivoThemeFile({ name: "Ember", scheme: "dark", colors, css: "color: red;" });
    const back = parseThemeText(text);
    expect(back).toEqual({
      name: "Ember",
      scheme: "dark",
      colors,
      css: "color: red;",
      kind: "kivobot",
    });
  });

  test("the file name is plain", () => {
    expect(exportFileName("Late night / v2!")).toBe("Late-night-v2.kivotheme.json");
    expect(exportFileName("???")).toBe("theme.kivotheme.json");
  });

  test("normalizeHex reads short and alpha forms", () => {
    expect(normalizeHex("#ABC")).toBe("#aabbcc");
    expect(normalizeHex("#aabbcc80")).toBe("#aabbcc");
    expect(normalizeHex("red")).toBeNull();
  });
});

describe("custom CSS", () => {
  test("keeps ordinary rules", () => {
    const r = sanitizeThemeCss(".card { border-radius: 2px; }\n--radius-card: 4px;");
    expect(r.error).toBeNull();
    expect(r.css).toContain("border-radius: 2px");
    expect(r.removed).toEqual([]);
  });

  test("drops @import and anything that could load a file", () => {
    const r = sanitizeThemeCss(
      `@import "https://evil.test/a.css";
@IMPORT url(x.css);
body { background: url( "https://evil.test/p.png" ) no-repeat; }
.a { background-image: image-set("a.png" 1x, "b.png" 2x); }
.b { mask: -webkit-image-set(url(a.png) 1x); }
@font-face { font-family: X; src: url(x.woff2); }`,
    );
    expect(r.error).toBeNull();
    expect(r.css.toLowerCase()).not.toContain("@import");
    expect(r.css.toLowerCase()).not.toContain("url(");
    expect(r.css.toLowerCase()).not.toContain("image-set(");
    expect(r.css).not.toContain("evil.test");
    expect(r.css).not.toContain(".png");
    expect(r.removed).toContain("@import");
    expect(r.removed).toContain("url()");
  });

  test("an escape cannot spell url or @import", () => {
    const r = sanitizeThemeCss(
      ".a { background: \\75 rl(https://x.test/a.png); }\n@\\69mport 'x.css';",
    );
    // The escape is dropped, not decoded, so what is left is plain text that loads nothing.
    expect(r.css).not.toMatch(/url\s*\(/i);
    expect(r.css).not.toMatch(/@import/i);
    expect(r.removed).toContain("escapes");
  });

  test("a stray brace is refused, so nothing escapes the theme's block", () => {
    expect(sanitizeThemeCss("} body { display: none; }").error).not.toBeNull();
    expect(sanitizeThemeCss(".a { color: red;").error).not.toBeNull();
    expect(sanitizeThemeCss('.a { content: "}"; }').error).toBeNull();
  });

  test("review: a line break inside a string cannot hide a brace", () => {
    // A browser ends the string at the line break, so the } on the next line would close
    // the theme's block and `body` would be styled outside it.
    const attack = '.a { content: "x\n} body { display: none } .b { color: "y"; }';
    expect(sanitizeThemeCss(attack).error).not.toBeNull();
    expect(sanitizeThemeCss(".a { font-family: 'Open\nSans' }").error).not.toBeNull();
  });

  test("review: removing an escape cannot make a new comment", () => {
    // `/\z*` becomes `/*` once the escape goes. It is removed again until nothing changes.
    const r = sanitizeThemeCss(
      ".a { color: red; } /\\z* } body { color: blue } /\\z*/ .b { color: red; }",
    );
    expect(r.css).not.toContain("/*");
    expect(r.css).not.toContain("*/");
    if (r.error === null) {
      let depth = 0;
      for (const ch of r.css) depth += ch === "{" ? 1 : ch === "}" ? -1 : 0;
      expect(depth).toBe(0);
    }
  });

  test("review: vendor image-set and a rebuilt </style are removed", () => {
    const r = sanitizeThemeCss(
      ".a { background: -moz-image-set(\"a.png\" 1x); mask: -o-image-set('b.png' 1x); }\n<</stylestyle",
    );
    expect(r.css.toLowerCase()).not.toContain("image-set");
    expect(r.css).not.toContain(".png");
    expect(r.css.toLowerCase()).not.toContain("<style");
    expect(r.css.toLowerCase()).not.toContain("</style");
  });

  test("the 20 KB limit is counted in bytes", () => {
    expect(sanitizeThemeCss("é".repeat(10_241)).error).toBe("Custom CSS can be at most 20 KB.");
    expect(sanitizeThemeCss("é".repeat(10_240)).error).toBeNull();
  });

  test("over 20 KB is refused", () => {
    expect(sanitizeThemeCss("a".repeat(20_481)).error).toBe("Custom CSS can be at most 20 KB.");
  });

  test("scoped under the theme's root attribute", () => {
    const css = scopedThemeCss("custom-abc", ".row { gap: 2px; }");
    expect(css.startsWith(':root[data-theme="custom-abc"] {')).toBe(true);
    expect(scopedThemeCss("kivo", ".row{}")).toBe("");
    expect(scopedThemeCss('custom-a"]{}', ".row{}")).toBe("");
  });
});

describe("custom themes in applyAppearance", () => {
  test("a known custom theme is used for its scheme; elsewhere kivo", () => {
    const colors = deriveTheme({ bg: "#101820", accent: "#ffb000", scheme: "dark" });
    setCustomThemes([{ id: "abc", name: "Gold", scheme: "dark", colors, css: "" }]);
    expect(customRef("abc")).toBe("custom-abc");
    expect(customIdOf("custom-abc")).toBe("abc");
    expect(customIdOf("moss")).toBeNull();
    const a = { ...DEFAULT_APPEARANCE, darkThemeId: "custom-abc", lightThemeId: "custom-abc" };
    const dark = appearanceProperties(a, "dark");
    expect(dark.attributes["data-theme"]).toBe("custom-abc");
    expect(dark.properties["--bg"]).toBe("#101820");
    expect(dark.properties["--accent"]).toBe("#ffb000");
    // A dark theme is not used for the light look.
    expect(appearanceProperties(a, "light").attributes["data-theme"]).toBe("kivo");
    // An unknown custom theme falls back.
    const gone = appearanceProperties({ ...a, darkThemeId: "custom-gone" }, "dark");
    expect(gone.attributes["data-theme"]).toBe("kivo");
    setCustomThemes([]);
  });
});

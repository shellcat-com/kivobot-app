import { describe, expect, test } from "bun:test";
import { THEMES } from "@kivobot/ui";
import {
  allowedProperty,
  CODE_COLORS,
  COLOR_TOKENS,
  type CssParser,
  cleanThemeCss,
  failingWithCss,
  type RuleLike,
  type ThemeColors,
} from "./cssAllow";
import { formatColor, parseColor } from "./cssColor";

// The colour-token pass on rule trees shaped like the browser's CSSOM. The browser test
// (tests/e2e/t27-themes.e2e.ts) runs the same code on a real CSSStyleSheet.

type Decls = Array<[string, string, ("important" | "")?]>;

function style(decls: Decls) {
  return {
    length: decls.length,
    item: (i: number) => decls[i]?.[0] ?? "",
    getPropertyValue: (n: string) => decls.find((d) => d[0] === n)?.[1] ?? "",
    getPropertyPriority: (n: string) => decls.find((d) => d[0] === n)?.[2] ?? "",
  };
}

class CSSStyleRule {
  constructor(
    readonly selectorText: string,
    decls: Decls,
    readonly cssRules: RuleLike[] = [],
  ) {
    this.style = style(decls);
  }
  style;
  get cssText() {
    return `${this.selectorText} { … }`;
  }
}
class CSSNestedDeclarations {
  constructor(decls: Decls) {
    this.style = style(decls);
  }
  style;
}
class CSSMediaRule {
  constructor(
    readonly conditionText: string,
    readonly cssRules: RuleLike[],
  ) {}
  cssText = "@media";
}
class CSSSupportsRule {
  constructor(
    readonly conditionText: string,
    readonly cssRules: RuleLike[],
  ) {}
  cssText = "@supports";
}
class CSSFontFaceRule {
  cssText = "@font-face { font-family: X; }";
  style = style([["font-family", "X"]]);
}
class CSSKeyframesRule {
  cssText = "@keyframes spin { }";
}

const DARK: ThemeColors = { colors: THEMES.kivo.dark, scheme: "dark" };
const LIGHT: ThemeColors = { colors: THEMES.kivo.light, scheme: "light" };

/** A parser that ignores the text and returns the tree the browser would build. */
const tree =
  (decls: Decls, ...inner: RuleLike[]): CssParser =>
  () => [new CSSStyleRule(":root", decls, inner)];

/** Cleans a tree against the dark Kivo theme. */
const clean = (decls: Decls, ...inner: RuleLike[]) =>
  cleanThemeCss("x", DARK, tree(decls, ...inner));

describe("custom CSS may only set colour tokens", () => {
  test("a colour token at the root is kept, written out again, and important", () => {
    const r = clean([["--accent", "#ff0066"]]);
    expect(r).toEqual({
      css: "--accent: #ff0066 !important;",
      tokens: { accent: "#ff0066" },
      dropped: [],
      error: null,
    });
  });

  test("every colour form is written as hex, whatever the theme wrote", () => {
    const r = clean([
      ["--accent", "RGB(255, 0, 102)"],
      ["--success", "hsl(120 100% 50%)"],
      ["--warning", "oklch(0.8 0.15 85)"],
      ["--danger", "red", "important"],
      ["--card", "#234"],
      ["--scrim", "rgba(0, 0, 0, 0.5)"],
    ]);
    expect(r.dropped).toEqual([]);
    expect(r.tokens.accent).toBe("#ff0066");
    expect(r.tokens.success).toBe("#00ff00");
    expect(r.tokens.warning).toMatch(/^#[0-9a-f]{6}$/);
    expect(r.tokens.danger).toBe("#ff0000");
    expect(r.tokens.card).toBe("#223344");
    expect(r.tokens.scrim).toBe("rgb(0 0 0 / 0.5)");
    expect(r.css.split("\n")).toHaveLength(6);
    for (const line of r.css.split("\n")) {
      expect(line).toMatch(/^--[a-z0-9-]+: (#[0-9a-f]{6}|rgb\([\d ./]+\)) !important;$/);
    }
  });

  test("attack: a rule that blinds the approval card is dropped whole", () => {
    const r = clean(
      [],
      new CSSStyleRule('[data-testid="approval-detail"]', [
        ["font-size", "0"],
        ["color", "transparent"],
      ]),
    );
    expect(r.css).toBe("");
    expect(r.dropped).toEqual(['[data-testid="approval-detail"] { … }']);
  });

  test("attack: --tw-translate-x cannot move a dialog off screen", () => {
    const r = clean([["--tw-translate-x", "-300vw"]]);
    expect(r.css).toBe("");
    expect(r.dropped).toEqual(["--tw-translate-x: -300vw"]);
  });

  test("attack: --control-height cannot collapse controls", () => {
    const r = clean([
      ["--control-height", "0"],
      ["--space-4", "0"],
      ["--radius-card", "4px"],
      ["--size-ui", "1px"],
      ["--font-ui", "serif"],
      ["--duration-press", "10s"],
      ["--scrim-blur", "200px"],
      ["--card-edge", "0 0 0 9999px #000"],
      ["--chat-width", "0"],
      ["--contrast", "0"],
    ]);
    expect(r.css).toBe("");
    expect(r.dropped).toHaveLength(10);
    expect(r.dropped[0]).toBe("--control-height: 0");
  });

  test("attack: --text cannot be transparent or see-through", () => {
    for (const value of [
      "transparent",
      "rgb(0 0 0 / 0)",
      "rgba(232, 238, 245, 0.99)",
      "#e8eef500",
      "hsl(0 0% 100% / 50%)",
      "currentColor",
    ]) {
      for (const token of ["--text", "--text-muted", "--text-faint", "--ink-on-fill", "--bg"]) {
        const r = clean([[token, value]]);
        expect(r.css, `${token}: ${value}`).toBe("");
        expect(r.dropped, `${token}: ${value}`).toHaveLength(1);
      }
    }
  });

  test("attack: --text cannot point at another token", () => {
    for (const value of [
      "var(--bg)",
      "color-mix(in srgb, var(--bg), var(--bg))",
      "rgb(from var(--bg) r g b)",
      "rgb(calc(1) 2 3)",
      "#fff #000",
      "light-dark(#000, #fff)",
      "",
    ]) {
      const r = clean([["--text", value]]);
      expect(r.css, value).toBe("");
      expect(r.dropped, value).toHaveLength(1);
    }
  });

  test("attack: text the colour of what it sits on is dropped", () => {
    // --text set to the window colour.
    const same = clean([["--text", THEMES.kivo.dark.bg]]);
    expect(same.css).toBe("");
    expect(same.dropped).toEqual(["--text: #0c1118 (text would be hard to read)"]);
    // A surface set to the text colour.
    const surface = clean([["--surface-1", THEMES.kivo.dark.text]]);
    expect(surface.css).toBe("");
    // Only the culprit goes: the window colour that hides the quiet text, not the rest.
    const both = clean([
      ["--text", "#999999"],
      ["--bg", "#808080"],
      ["--accent", "#ff0066"],
    ]);
    expect(both.css).toBe("--text: #999999 !important;\n--accent: #ff0066 !important;");
    expect(both.dropped).toEqual(["--bg: #808080 (text would be hard to read)"]);
    // --text the colour of the window does not take --success with it.
    const pair = clean([
      ["--text", "#0c1118"],
      ["--success", "#33dd88"],
    ]);
    expect(pair.css).toBe("--success: #33dd88 !important;");
    // Two tokens that only fail together both go.
    const together = clean([
      ["--card", "#ffffff"],
      ["--code-string", "#f0f0f0"],
      ["--text", "#000000"],
      ["--bg", "#ffffff"],
      ["--surface-1", "#ffffff"],
      ["--surface-2", "#ffffff"],
      ["--surface-3", "#ffffff"],
    ]);
    expect(together.tokens.text).toBeUndefined();
    // A derived surface, a wash over a surface, and a button's label.
    expect(clean([["--card", "#e8eef5"]]).css).toBe("");
    expect(clean([["--hover-wash", "#e8eef5"]]).css).toBe("");
    expect(clean([["--diff-add", "rgb(232 238 245 / 0.95)"]]).css).toBe("");
    expect(clean([["--ink-on-fill", THEMES.kivo.dark.accent]]).css).toBe("");
    expect(clean([["--code-string", "#171f29"]]).css).toBe("");
    expect(clean([["--bot-ember-ink", "#f2805a"]]).css).toBe("");
  });

  test("readable colour changes are kept in both schemes", () => {
    const dark = clean([
      ["--bg", "#000000"],
      ["--text", "#ffffff"],
      ["--card", "#101010"],
      ["--hover-wash", "rgb(255 255 255 / 0.08)"],
    ]);
    expect(dark.dropped).toEqual([]);
    expect(Object.keys(dark.tokens)).toEqual(["bg", "text", "card", "hover-wash"]);
    const light = cleanThemeCss(
      "x",
      LIGHT,
      tree([
        ["--accent", "#b00040"],
        ["--surface-1", "#fffdf5"],
      ]),
    );
    expect(light.dropped).toEqual([]);
    expect(light.css).toBe("--accent: #b00040 !important;\n--surface-1: #fffdf5 !important;");
  });

  test("a nested rule is dropped, even one with only colours", () => {
    const r = clean(
      [["--accent", "#ff0066"]],
      new CSSStyleRule(".row", [["color", "rgb(1, 2, 3)"]]),
      new CSSStyleRule("&", [["--text", "#000000"]]),
      new CSSStyleRule(".chat::before", [["content", '"Approved"']]),
    );
    expect(r.css).toBe("--accent: #ff0066 !important;");
    expect(r.dropped).toEqual([".row { … }", "& { … }", ".chat::before { … }"]);
  });

  test("@media and @supports are dropped, and every other at-rule", () => {
    const r = clean(
      [],
      new CSSMediaRule("(max-width: 600px)", [new CSSStyleRule("&", [["--accent", "#ff0066"]])]),
      new CSSSupportsRule("(display: grid)", [new CSSStyleRule("&", [["--accent", "#ff0066"]])]),
      new CSSFontFaceRule() as unknown as RuleLike,
      new CSSKeyframesRule() as unknown as RuleLike,
    );
    expect(r.css).toBe("");
    expect(r.dropped).toEqual([
      "@media (max-width: 600px) { … }",
      "@supports (display: grid) { … }",
      "@font-face { font-family: X; }",
      "@keyframes spin { }",
    ]);
  });

  test("plain properties at the root are dropped", () => {
    const r = clean([
      ["color", "red"],
      ["font-size", "0"],
      ["display", "none"],
      ["--Text", "#000000"],
      ["--accent", "#ff0066"],
    ]);
    expect(r.css).toBe("--accent: #ff0066 !important;");
    expect(r.dropped.map((d) => d.split(":")[0])).toEqual([
      "color",
      "font-size",
      "display",
      "--Text",
    ]);
  });

  test("declarations after a nested rule are still the root's", () => {
    const r = clean(
      [],
      new CSSStyleRule(".a", [["color", "red"]]),
      new CSSNestedDeclarations([
        ["--accent", "#ff0066"],
        ["--control-height", "0"],
      ]) as unknown as RuleLike,
    );
    expect(r.css).toBe("--accent: #ff0066 !important;");
    expect(r.dropped).toEqual([".a { … }", "--control-height: 0"]);
  });

  test("a rule beside the wrapper is dropped", () => {
    const parse: CssParser = () => [
      new CSSStyleRule(":root", [["--accent", "#ff0066"]]),
      new CSSStyleRule("body", [["--text", "#000000"]]),
    ];
    const r = cleanThemeCss("x", DARK, parse);
    expect(r.css).toBe("--accent: #ff0066 !important;");
    expect(r.dropped).toEqual(["body { … }"]);
  });

  test("a theme whose own colours cannot be read keeps no CSS", () => {
    const broken = { colors: { ...THEMES.kivo.dark, bg: "nope" }, scheme: "dark" as const };
    const r = cleanThemeCss("x", broken, tree([["--accent", "#ff0066"]]));
    expect(r.css).toBe("");
    expect(r.dropped).toEqual(["--accent: #ff0066"]);
  });

  test("where the page cannot parse CSS, nothing is applied", () => {
    expect(cleanThemeCss("--accent: #ff0066;", DARK, () => null)).toEqual({
      css: "",
      tokens: {},
      dropped: [],
      error: null,
    });
    // No CSSStyleSheet under bun: the default parser fails closed.
    expect(cleanThemeCss("--accent: #ff0066;", DARK).css).toBe("");
  });

  test("the text pass still refuses first", () => {
    const r = cleanThemeCss('.a { content: "x\n} body { display: none }', DARK, tree([]));
    expect(r.error).not.toBeNull();
    expect(r.css).toBe("");
  });

  test("cleaning what was cleaned changes nothing", () => {
    const first = clean([
      ["--accent", "#ff0066"],
      ["--scrim", "rgb(0 0 0 / 0.5)"],
    ]);
    const again = clean(Object.entries(first.tokens).map(([k, v]) => [`--${k}`, v]));
    expect(again.css).toBe(first.css);
  });
});

describe("the list of colour tokens", () => {
  test("every token is a colour that tokens.css defines", async () => {
    const css = await Bun.file(
      new URL("../../../../../packages/ui/src/tokens.css", import.meta.url),
    ).text();
    for (const token of COLOR_TOKENS) {
      const value = new RegExp(`--${token}(?:-base)?:\\s*([^;]+);`).exec(css)?.[1] ?? "";
      expect(value, token).toMatch(/^(#[0-9a-f]{6}$|rgb\(|var\(--|color-mix\()/);
    }
    for (const scheme of ["dark", "light"] as const) {
      for (const [token, value] of Object.entries(CODE_COLORS[scheme])) {
        expect(css, token).toContain(`--${token}: ${value};`);
      }
    }
  });

  test("no size, space, radius, font, duration, or Tailwind token is on it", () => {
    for (const ok of ["--bg", "--text", "--accent", "--card", "--bot-ember", "--code-string"]) {
      expect(allowedProperty(ok)).toBe(true);
    }
    for (const no of [
      "color",
      "border",
      "box-shadow",
      "font-size",
      "--x",
      "--tw-translate-x",
      "--control-height",
      "--row-height",
      "--space-1",
      "--radius-card",
      "--size-ui",
      "--font-ui",
      "--leading-body",
      "--duration-press",
      "--ease",
      "--scrim-blur",
      "--card-edge",
      "--shadow-1",
      "--focus-ring-width",
      "--dialog-width",
      "--contrast",
      "--border-base",
      "--BG",
    ]) {
      expect(allowedProperty(no), no).toBe(false);
    }
    for (const token of COLOR_TOKENS) {
      expect(token, token).not.toMatch(
        /width|height|space|radius|size|font|leading|duration|ease|blur|edge|shadow-\d|avatar|tw-/,
      );
    }
  });
});

describe("reading a colour", () => {
  test("the forms it knows", () => {
    const hex = (v: string) => {
      const c = parseColor(v);
      return c ? formatColor(c) : null;
    };
    expect(hex("#FF0066")).toBe("#ff0066");
    expect(hex("#f06")).toBe("#ff0066");
    expect(hex("#ff006680")).toBe("rgb(255 0 102 / 0.502)");
    expect(hex("rgb(255 0 102)")).toBe("#ff0066");
    expect(hex("rgb(100%, 0%, 40%)")).toBe("#ff0066");
    expect(hex("rgba(255, 0, 102, 1)")).toBe("#ff0066");
    expect(hex("hsl(0, 100%, 50%)")).toBe("#ff0000");
    expect(hex("hsla(240deg 100% 50% / 1)")).toBe("#0000ff");
    expect(hex("oklch(1 0 0)")).toBe("#ffffff");
    expect(hex("oklch(0% 0 0)")).toBe("#000000");
    expect(hex("oklch(62.8% 0.2577 29.23)")).toBe("#ff0000");
    expect(hex(" White ")).toBe("#ffffff");
  });

  test("everything else is not a colour", () => {
    for (const no of [
      "",
      "transparent",
      "currentcolor",
      "inherit",
      "rebeccapurple",
      "#ff00f",
      "#ggg",
      "rgb(1 2)",
      "rgb(1 2 3 4)",
      "rgb(1, 2, 3 / 0.5)",
      "rgb(none 2 3)",
      "rgb(1 2 3) url(x)",
      "var(--bg)",
      "url(https://evil.test/a.png)",
      "color-mix(in srgb, red, blue)",
      "oklch(0.5, 0.1, 20)",
      "hsl(1turn 50% 50%)",
      "rgb(1e2 2 3)",
    ]) {
      expect(parseColor(no), no).toBeNull();
    }
  });
});

describe("the readability check with the CSS in place", () => {
  test("a kept colour that is under the full minimum is reported", () => {
    // 4.3 to 1 on surface 3: over the floor, so it is kept, and under 4.5, so it is told.
    const r = clean([["--text", "#858b93"]]);
    expect(r.tokens.text).toBe("#858b93");
    const pairs = failingWithCss(DARK, r.tokens);
    expect(pairs.some((p) => p.fg === "text" && p.bg === "surface-3")).toBe(true);
    expect(failingWithCss(DARK, {})).toEqual([]);
    expect(failingWithCss(DARK, clean([["--accent", "#5fd0cf"]]).tokens)).toEqual([]);
  });
});

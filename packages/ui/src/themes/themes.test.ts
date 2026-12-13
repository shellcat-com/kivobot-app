import { describe, expect, test } from "bun:test";
import { AVATAR_COLORS } from "../avatar/types.ts";
import {
  type AppearanceTarget,
  appearanceProperties,
  applyAppearance,
  DEFAULT_APPEARANCE,
  fontStack,
  resolveScheme,
} from "./appearance.ts";
import { contrast, mix } from "./color.ts";
import { GENERATED_END, GENERATED_START, renderSchemeCss } from "./css.ts";
import { BASE_TOKENS, THEME_IDS, THEMES, type ThemeId } from "./data.ts";
import { contrastPairs, themeTokens } from "./derive.ts";

const tokensCss = await Bun.file(new URL("../tokens.css", import.meta.url)).text();

describe("colour helpers", () => {
  test("contrast matches known WCAG values", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });
  test("mix is linear in sRGB like color-mix(in srgb)", () => {
    expect(mix("#ff0000", "#0000ff", 0.5)).toBe("#800080");
    expect(mix("#123456", "#ffffff", 1)).toBe("#123456");
  });
});

describe("themes", () => {
  test("six themes, each with every base token in both schemes", () => {
    expect(THEME_IDS).toEqual(["kivo", "graphite", "moss", "canyon", "orchid", "paper"]);
    for (const id of THEME_IDS) {
      for (const scheme of ["dark", "light"] as const) {
        expect(Object.keys(THEMES[id][scheme]).sort()).toEqual([...BASE_TOKENS].sort());
      }
    }
  });

  for (const id of THEME_IDS) {
    for (const scheme of ["dark", "light"] as const) {
      test(`${id} ${scheme}: every pair meets section 10 at contrast 1`, () => {
        const failing = contrastPairs(id, scheme)
          .filter((p) => p.ratio < p.min)
          .map((p) => `${p.fg} on ${p.bg}: ${p.ratio.toFixed(2)} < ${p.min}`);
        expect(failing).toEqual([]);
      });
    }
  }

  test("dark surfaces step lighter, light surfaces step darker, behind the cards", () => {
    for (const id of THEME_IDS) {
      const d = THEMES[id].dark;
      expect(contrast(d["surface-3"], "#000000")).toBeGreaterThan(
        contrast(d["surface-2"], "#000000"),
      );
      expect(contrast(d["surface-2"], "#000000")).toBeGreaterThan(
        contrast(d["surface-1"], "#000000"),
      );
      expect(contrast(d["surface-1"], "#000000")).toBeGreaterThan(contrast(d.bg, "#000000"));
    }
  });
});

describe("tokens.css", () => {
  test("the generated scheme block matches the theme data", () => {
    const start = tokensCss.indexOf(GENERATED_START);
    const end = tokensCss.indexOf(GENERATED_END) + GENERATED_END.length;
    expect(tokensCss.slice(start, end)).toBe(renderSchemeCss());
  });

  test("defines every token named in master plan 8.3", () => {
    const names = [
      ...BASE_TOKENS,
      ...AVATAR_COLORS.flatMap((c) => [`bot-${c}`, `bot-${c}-soft`, `bot-${c}-ink`]),
      "font-ui",
      "font-prompt",
      "font-code",
      "size-ui",
      "size-prompt",
      "size-code",
      "chat-width",
      "contrast",
      "radius-control",
      "radius-card",
      "radius-dialog",
      "radius-sheet",
      "radius-full",
      "space-1",
      "space-2",
      "space-3",
      "space-4",
      "space-6",
      "space-8",
      "space-12",
      "shadow-1",
      "shadow-2",
    ];
    const missing = names.filter((n) => !new RegExp(`--${n}\\s*:`).test(tokensCss));
    expect(missing).toEqual([]);
  });

  test("code colours pass 4.5:1 on surface-1, -2, and -3 in every theme and scheme", () => {
    const block = (selector: string) => {
      const at = tokensCss.lastIndexOf(selector);
      return tokensCss.slice(at, tokensCss.indexOf("}", at));
    };
    const blocks = {
      dark: block(':root[data-scheme="dark"] {\n  --code-'),
      light: block(':root[data-scheme="light"] {\n  --code-'),
    };
    const failures: string[] = [];
    for (const scheme of ["dark", "light"] as const) {
      const codes = [...blocks[scheme].matchAll(/--(code-[a-z]+):\s*(#[0-9a-f]{6})/g)];
      expect(codes.map((m) => m[1])).toEqual([
        "code-keyword",
        "code-string",
        "code-function",
        "code-constant",
        "code-parameter",
      ]);
      for (const id of THEME_IDS) {
        for (const surface of ["surface-1", "surface-2", "surface-3"] as const) {
          for (const [, name, value] of codes) {
            const ratio = contrast(value ?? "", THEMES[id][scheme][surface]);
            if (ratio < 4.5) failures.push(`${id} ${scheme} ${name} on ${surface}: ${ratio}`);
          }
        }
      }
    }
    expect(failures).toEqual([]);
  });
});

describe("applyAppearance", () => {
  function fakeRoot() {
    const props = new Map<string, string>();
    const attrs = new Map<string, string>();
    const target: AppearanceTarget = {
      style: { setProperty: (n, v) => props.set(n, v) },
      setAttribute: (n, v) => attrs.set(n, v),
    };
    return { target, props, attrs };
  }

  test("writes scheme, theme, contrast, chat width, fonts, and sizes onto the root", () => {
    const { target, props, attrs } = fakeRoot();
    const scheme = applyAppearance(
      {
        ...DEFAULT_APPEARANCE,
        colorScheme: "light",
        lightThemeId: "moss",
        darkThemeId: "canyon",
        contrast: 1.3,
        chatWidth: "wide",
        interfaceFont: "Avenir Next",
        interfaceSize: 16,
        codeFont: "Menlo",
        codeSize: 12,
        wordWrap: false,
      },
      target,
    );
    expect(scheme).toBe("light");
    expect(attrs.get("data-scheme")).toBe("light");
    expect(attrs.get("data-theme")).toBe("moss");
    expect(props.get("--bg")).toBe(THEMES.moss.light.bg);
    expect(props.get("--accent")).toBe(THEMES.moss.light.accent);
    expect(props.get("--text-muted-base")).toBe(THEMES.moss.light["text-muted"]);
    expect(props.get("--contrast")).toBe("1.3");
    expect(props.get("--chat-width")).toBe("920px");
    expect(props.get("--font-ui")).toStartWith('"Avenir Next", ');
    expect(props.get("--font-code")).toStartWith('"Menlo", ');
    expect(props.get("--size-ui")).toBe("16px");
    expect(props.get("--size-code")).toBe("12px");
    expect(props.get("--code-white-space")).toBe("pre");
  });

  test("the light look and the dark look use their own theme", () => {
    const a = { ...DEFAULT_APPEARANCE, lightThemeId: "moss", darkThemeId: "canyon" };
    expect(appearanceProperties(a, "light").attributes["data-theme"]).toBe("moss");
    expect(appearanceProperties(a, "light").properties["--bg"]).toBe(THEMES.moss.light.bg);
    expect(appearanceProperties(a, "dark").attributes["data-theme"]).toBe("canyon");
    expect(appearanceProperties(a, "dark").properties["--bg"]).toBe(THEMES.canyon.dark.bg);
  });

  test("clamps contrast and sizes to their ranges", () => {
    const { properties } = appearanceProperties(
      { ...DEFAULT_APPEARANCE, contrast: 9, interfaceSize: 4 },
      "dark",
    );
    expect(properties["--contrast"]).toBe("1.5");
    expect(properties["--size-ui"]).toBe("13px");
  });

  test("a contrast or size that is not a number falls back to the default", () => {
    const { properties } = appearanceProperties(
      {
        ...DEFAULT_APPEARANCE,
        contrast: Number.NaN,
        interfaceSize: Number.NaN,
        promptSize: Number.POSITIVE_INFINITY,
        codeSize: Number.NaN,
      },
      "dark",
    );
    expect(properties["--contrast"]).toBe(String(DEFAULT_APPEARANCE.contrast));
    expect(properties["--size-ui"]).toBe(`${DEFAULT_APPEARANCE.interfaceSize}px`);
    expect(properties["--size-prompt"]).toBe(`${DEFAULT_APPEARANCE.promptSize}px`);
    expect(properties["--size-code"]).toBe(`${DEFAULT_APPEARANCE.codeSize}px`);
  });

  test("an unknown theme id falls back to kivo", () => {
    const unknown = "no-such-theme" as ThemeId;
    expect(themeTokens(unknown, "dark")).toEqual(themeTokens("kivo", "dark"));
    const { properties, attributes } = appearanceProperties(
      { ...DEFAULT_APPEARANCE, lightThemeId: unknown },
      "light",
    );
    expect(properties["--bg"]).toBe(THEMES.kivo.light.bg);
    expect(attributes["data-theme"]).toBe("kivo");
  });

  test("system follows the preference; explicit choices win", () => {
    expect(resolveScheme("system", true)).toBe("dark");
    expect(resolveScheme("system", false)).toBe("light");
    expect(resolveScheme("light", true)).toBe("light");
    expect(resolveScheme("dark", false)).toBe("dark");
  });

  test("dark is the default scheme (8.3)", () => {
    expect(DEFAULT_APPEARANCE.colorScheme).toBe("dark");
    expect(DEFAULT_APPEARANCE.lightThemeId).toBe("kivo");
    expect(DEFAULT_APPEARANCE.darkThemeId).toBe("kivo");
  });

  test("the system font stays the system's own", () => {
    expect(fontStack("system", "ui")).toContain("-apple-system");
    expect(fontStack("system", "code")).toContain("ui-monospace");
  });
});

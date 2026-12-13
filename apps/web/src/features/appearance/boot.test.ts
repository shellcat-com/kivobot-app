import { describe, expect, test } from "bun:test";
import {
  type Appearance,
  appearanceProperties,
  DEFAULT_APPEARANCE,
  deriveTheme,
  resolveScheme,
  setCustomThemes,
  THEME_IDS,
} from "@kivobot/ui";
import {
  APPEARANCE_CACHE_KEY,
  applyCachedAppearance,
  applyDefaultAppearance,
  cleanAppearance,
  readCachedAppearance,
} from "../shell/appearance";
import { BOOT_END, BOOT_START, bootBlock, extractBlock, withBlock } from "./boot";
import { CUSTOM_CACHE_KEY } from "./bootKeys";
import { syncCustomThemes } from "./themes";

const INDEX = new URL("../../../index.html", import.meta.url).pathname;

async function indexHtml(): Promise<string> {
  return Bun.file(INDEX).text();
}

/** The JavaScript inside the block's script tag. */
function scriptOf(block: string): string {
  const open = block.indexOf("<script>");
  const close = block.lastIndexOf("</script>");
  return block.slice(open + "<script>".length, close);
}

interface Root {
  props: Record<string, string>;
  attrs: Record<string, string>;
}

/** Runs the block the way a browser would, against a fake page. */
function runBoot(
  script: string,
  cached: string | null,
  prefersDark = true,
  custom: string | null = null,
): Root & { styles: Array<{ id: string; textContent: string }> } {
  return runBootWith(
    script,
    cached,
    custom === null ? {} : { [CUSTOM_CACHE_KEY]: custom },
    prefersDark,
  );
}

/** The same, with any other local storage keys the page holds. */
function runBootWith(
  script: string,
  cached: string | null,
  others: Record<string, string>,
  prefersDark = true,
): Root & { styles: Array<{ id: string; textContent: string }> } {
  const root = {
    props: {} as Record<string, string>,
    attrs: {} as Record<string, string>,
    styles: [] as Array<{ id: string; textContent: string }>,
  };
  const documentElement = {
    style: {
      setProperty: (n: string, v: string) => {
        root.props[n] = v;
      },
    },
    setAttribute: (n: string, v: string) => {
      root.attrs[n] = v;
    },
  };
  const storage = {
    getItem: (k: string) => (k === APPEARANCE_CACHE_KEY ? cached : (others[k] ?? null)),
  };
  const matchMedia = (q: string) => ({ matches: q.includes("dark") ? prefersDark : false });
  const head = {
    appendChild: (el: { id: string; textContent: string }) => root.styles.push(el),
  };
  const createElement = () => ({ id: "", textContent: "" });
  new Function("localStorage", "document", "matchMedia", script)(
    storage,
    { documentElement, head, createElement },
    matchMedia,
  );
  return root;
}

/** Only what the page paints, for comparing with applyAppearance. */
function painted(root: Root): Root {
  return { props: root.props, attrs: root.attrs };
}

/** What applyAppearance writes for the same cached value (as readCachedAppearance reads it). */
function expected(cached: Partial<Appearance>, prefersDark: boolean): Root {
  const a = { ...DEFAULT_APPEARANCE, ...cached } as Appearance;
  const scheme = resolveScheme(a.colorScheme, prefersDark);
  const { properties, attributes } = appearanceProperties(a, scheme);
  return { props: { ...properties, "background-color": "var(--bg)" }, attrs: attributes };
}

describe("the before-first-paint block (master plan 8.7)", () => {
  test("index.html holds the current block once, in the head, before the app script", async () => {
    const html = await indexHtml();
    expect(extractBlock(html)).toBe(bootBlock());
    expect(html.split(BOOT_START).length).toBe(2);
    expect(html.indexOf(BOOT_END)).toBeLessThan(html.indexOf("</head>"));
    expect(html.indexOf(BOOT_END)).toBeLessThan(html.indexOf('src="/src/main.tsx"'));
    // A plain script, so it runs while the head is parsed, before the first paint.
    expect(bootBlock()).toContain("<script>");
    expect(bootBlock()).not.toMatch(/<script[^>]*(type="module"|defer|async)/);
  });

  test("withBlock replaces the old block and leaves the rest of the page alone", async () => {
    const html = await indexHtml();
    expect(withBlock(html)).toBe(html);
    const placeholder = html.replace(
      extractBlock(html) ?? "",
      "    <!-- before-first-paint: the appearance task (T16) puts its block here. -->",
    );
    expect(withBlock(placeholder)).toBe(html);
  });

  test("every theme in both schemes paints exactly what applyAppearance paints", async () => {
    const script = scriptOf(extractBlock(await indexHtml()) ?? "");
    for (const themeId of THEME_IDS) {
      for (const colorScheme of ["light", "dark"] as const) {
        const cached: Partial<Appearance> = {
          colorScheme,
          lightThemeId: themeId,
          darkThemeId: themeId,
          contrast: 1.3,
          chatWidth: "wide",
          interfaceFont: "Avenir Next",
          interfaceSize: 16,
          promptFont: "SF Pro",
          promptSize: 15,
          codeFont: "Menlo",
          codeSize: 12,
          wordWrap: false,
        };
        const got = runBoot(script, JSON.stringify(cached));
        expect(painted(got), `${themeId} ${colorScheme}`).toEqual(expected(cached, true));
        expect(got.attrs["data-theme"]).toBe(themeId);
        expect(got.attrs["data-scheme"]).toBe(colorScheme);
      }
    }
  });

  test("System follows the Mac's setting", async () => {
    const script = scriptOf(extractBlock(await indexHtml()) ?? "");
    const cached = {
      colorScheme: "system" as const,
      lightThemeId: "moss" as const,
      darkThemeId: "canyon" as const,
    };
    for (const prefersDark of [true, false]) {
      const got = runBoot(script, JSON.stringify(cached), prefersDark);
      expect(painted(got)).toEqual(expected(cached, prefersDark));
      expect(got.attrs["data-scheme"]).toBe(prefersDark ? "dark" : "light");
      expect(got.attrs["data-color-scheme"]).toBe("system");
    }
  });

  test("a partial, odd, or out-of-range cache gives the same result as the app", async () => {
    const script = scriptOf(extractBlock(await indexHtml()) ?? "");
    const odd = [
      {},
      { lightThemeId: "paper" },
      { darkThemeId: "paper" },
      { lightThemeId: "neon", colorScheme: "light" },
      { darkThemeId: "custom-missing" },
      { contrast: 9, interfaceSize: 40, promptSize: 2, codeSize: "big" },
      { interfaceFont: "Some Font", codeFont: 'Odd "Mono"', promptFont: "Courier New" },
      { chatWidth: "huge", wordWrap: true },
      { chatWidth: "toString" },
      { chatWidth: "constructor", darkThemeId: "hasOwnProperty" },
    ] as Array<Partial<Appearance>>;
    for (const cached of odd) {
      expect(painted(runBoot(script, JSON.stringify(cached))), JSON.stringify(cached)).toEqual(
        expected(cached, true),
      );
    }
  });

  test("a chat width that is not one of ours gives Comfortable, in the app and the block", async () => {
    const script = scriptOf(extractBlock(await indexHtml()) ?? "");
    for (const chatWidth of ["toString", "valueOf", "__proto__", "huge", 5, null]) {
      const a = { ...DEFAULT_APPEARANCE, chatWidth } as unknown as Appearance;
      expect(appearanceProperties(a, "dark").properties["--chat-width"]).toBe("760px");
      const got = runBoot(script, JSON.stringify({ chatWidth }));
      expect(got.props["--chat-width"], String(chatWidth)).toBe("760px");
    }
    const wide = { ...DEFAULT_APPEARANCE, chatWidth: "wide" } as Appearance;
    expect(appearanceProperties(wide, "dark").properties["--chat-width"]).toBe("920px");
  });

  test("a custom theme from the cache paints what applyAppearance paints, with its CSS", async () => {
    const script = scriptOf(extractBlock(await indexHtml()) ?? "");
    const theme = {
      id: "01CUSTOM",
      name: "Gold",
      scheme: "dark" as const,
      colors: deriveTheme({ bg: "#101820", accent: "#ffb000", scheme: "dark" }),
      css: "--accent: #ff0066;\n.row { color: red; }",
    };
    const stored: Record<string, string> = {};
    const g = globalThis as Record<string, unknown>;
    const before = g.localStorage;
    g.localStorage = {
      getItem: (k: string) => stored[k] ?? null,
      setItem: (k: string, v: string) => {
        stored[k] = v;
      },
      removeItem: (k: string) => {
        delete stored[k];
      },
    };
    // A stand-in for the browser's parser, which bun does not have: the tree a browser
    // builds for `:root { --accent: #ff0066; .row { color: red; } }`.
    const decls = (list: Array<[string, string]>) => ({
      length: list.length,
      item: (i: number) => list[i]?.[0] ?? "",
      getPropertyValue: (n: string) => list.find((d) => d[0] === n)?.[1] ?? "",
      getPropertyPriority: () => "",
    });
    class CSSStyleRule {
      constructor(
        readonly selectorText: string,
        readonly style: ReturnType<typeof decls>,
        readonly cssRules: CSSStyleRule[] = [],
      ) {}
    }
    const sheetBefore = g.CSSStyleSheet;
    g.CSSStyleSheet = class {
      cssRules: CSSStyleRule[] = [];
      replaceSync() {
        this.cssRules = [
          new CSSStyleRule(":root", decls([["--accent", "#ff0066"]]), [
            new CSSStyleRule(".row", decls([["color", "red"]])),
          ]),
        ];
      }
    };
    try {
      syncCustomThemes([theme]);
    } finally {
      g.localStorage = before;
      g.CSSStyleSheet = sheetBefore;
    }
    const cached = { colorScheme: "dark" as const, darkThemeId: "custom-01CUSTOM" };
    const got = runBoot(script, JSON.stringify(cached), true, stored[CUSTOM_CACHE_KEY] ?? null);
    expect(painted(got)).toEqual(expected(cached, true));
    expect(got.attrs["data-theme"]).toBe("custom-01CUSTOM");
    expect(got.props["--bg"]).toBe("#101820");
    // Only the colour token is cached and painted. The `.row` rule is gone.
    expect(got.styles.map((s) => s.textContent)).toEqual([
      ':root[data-theme="custom-01CUSTOM"] {\n--accent: #ff0066 !important;\n}\n',
    ]);
    // A cache written under the old name, before the rules got stricter, is not read.
    expect(CUSTOM_CACHE_KEY).toBe("kivobot.appearance.custom.v2");
    const old = runBootWith(script, JSON.stringify(cached), {
      "kivobot.appearance.custom": stored[CUSTOM_CACHE_KEY] ?? "",
    });
    expect(old.attrs["data-theme"]).toBe("kivo");
    expect(old.styles).toEqual([]);
    // In the light look the dark custom theme is not used.
    const light = runBoot(
      script,
      JSON.stringify({ ...cached, colorScheme: "light", lightThemeId: "custom-01CUSTOM" }),
      true,
      stored[CUSTOM_CACHE_KEY] ?? null,
    );
    expect(light.attrs["data-theme"]).toBe("kivo");
    expect(light.styles).toEqual([]);
    // A damaged custom cache keeps the built-in theme.
    const damaged = runBoot(script, JSON.stringify(cached), true, "{nope");
    expect(damaged.attrs["data-theme"]).toBe("kivo");
    setCustomThemes([]);
  });

  test("a cache from before T27 with one themeId uses it for both looks", async () => {
    const script = scriptOf(extractBlock(await indexHtml()) ?? "");
    for (const colorScheme of ["light", "dark"] as const) {
      const got = runBoot(script, JSON.stringify({ colorScheme, themeId: "orchid" }));
      expect(got.attrs["data-theme"]).toBe("orchid");
    }
  });

  test("with no cache or a damaged one it writes nothing and does not throw", async () => {
    const script = scriptOf(extractBlock(await indexHtml()) ?? "");
    for (const cached of [null, "", "{not json", "null", "42", '"text"']) {
      expect(painted(runBoot(script, cached))).toEqual({ props: {}, attrs: {} });
    }
  });
});

describe("a damaged cache never gives a blank app (review round 2)", () => {
  /** Runs `fn` with a fake local storage and a fake page, and returns what was painted. */
  function withPage(cached: string | null, fn: () => void): Root {
    const root: Root = { props: {}, attrs: {} };
    const g = globalThis as Record<string, unknown>;
    const before = { localStorage: g.localStorage, document: g.document };
    g.localStorage = { getItem: (k: string) => (k === APPEARANCE_CACHE_KEY ? cached : null) };
    g.document = {
      documentElement: {
        style: {
          setProperty: (n: string, v: string) => {
            root.props[n] = v;
          },
        },
        setAttribute: (n: string, v: string) => {
          root.attrs[n] = v;
        },
      },
    };
    try {
      fn();
    } finally {
      g.localStorage = before.localStorage;
      g.document = before.document;
    }
    return root;
  }

  const defaults = () => withPage(null, applyCachedAppearance);

  test("a cache from before T27 keeps its theme for both looks, so there is no Kivo flash", () => {
    const got = withPage('{"themeId":"moss","colorScheme":"light"}', applyCachedAppearance);
    expect(got.attrs["data-theme"]).toBe("moss");
    const set = withPage(
      '{"themeId":"moss","darkThemeId":"paper","colorScheme":"dark"}',
      applyCachedAppearance,
    );
    expect(set.attrs["data-theme"]).toBe("paper");
  });

  const damaged: Array<[string, Partial<Appearance>]> = [
    ['{"interfaceFont":5}', {}],
    ['{"promptFont":{"a":1},"codeFont":["Menlo"],"interfaceFont":null}', {}],
    ['{"contrast":"high","interfaceSize":"14","promptSize":null,"codeSize":[13]}', {}],
    ['{"contrast":9,"interfaceSize":40,"promptSize":2,"codeSize":11}', {}],
    ['{"contrast":1e999,"interfaceSize":-1}', {}],
    ['{"colorScheme":"sepia","chatWidth":"toString","wordWrap":"yes"}', {}],
    ['{"colorScheme":7,"chatWidth":{},"darkThemeId":3,"wordWrap":0}', {}],
    [
      '{"darkThemeId":"moss","interfaceFont":5,"codeSize":12}',
      { darkThemeId: "moss", codeSize: 12 },
    ],
    [
      '{"colorScheme":"light","contrast":1.5,"junk":true,"__proto__":{"x":1}}',
      {
        colorScheme: "light",
        contrast: 1.5,
      },
    ],
    ["[1,2,3]", {}],
  ];

  test("fields of the wrong type or out of range are dropped, good ones are kept", () => {
    for (const [raw, kept] of damaged) {
      expect(cleanAppearance(JSON.parse(raw)), raw).toEqual(kept);
    }
    for (const value of [null, undefined, 42, "text", []]) {
      expect(cleanAppearance(value)).toEqual({});
    }
    // A whole good look passes through untouched.
    expect(cleanAppearance({ ...DEFAULT_APPEARANCE })).toEqual({ ...DEFAULT_APPEARANCE });
  });

  test("each damaged cache is read as the defaults plus its good fields", () => {
    for (const [raw, kept] of damaged) {
      let read: Appearance | null = null;
      withPage(raw, () => {
        read = readCachedAppearance();
      });
      expect(read as Appearance | null, raw).toEqual({
        ...DEFAULT_APPEARANCE,
        ...kept,
      } as Appearance);
    }
  });

  test("applyCachedAppearance paints every damaged cache without throwing", () => {
    for (const [raw, kept] of damaged) {
      const got = withPage(raw, applyCachedAppearance);
      const want = expected(kept, true);
      delete want.props["background-color"];
      expect(got, raw).toEqual(want);
    }
    for (const raw of ["{not json", "null", "42", '"text"', ""]) {
      expect(withPage(raw, applyCachedAppearance), raw).toEqual(defaults());
    }
    expect(defaults().attrs["data-theme"]).toBe("kivo");
  });

  test("with no page to paint on, neither call throws (the guard in main.tsx)", () => {
    const g = globalThis as Record<string, unknown>;
    const before = g.document;
    g.document = undefined;
    try {
      expect(() => applyCachedAppearance()).not.toThrow();
      expect(() => applyDefaultAppearance()).not.toThrow();
    } finally {
      g.document = before;
    }
  });
});

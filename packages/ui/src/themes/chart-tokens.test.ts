import { describe, expect, test } from "bun:test";
import { contrast } from "./color.ts";
import { THEME_IDS, THEMES } from "./data.ts";

// The chart series colours (M2, T52) sit on a chart's surface-1 box, and on the window in a
// page. Each must reach 3:1 against both, in every theme and scheme (DESIGN.md: graphics and
// control borders are at least 3:1).

const tokensCss = await Bun.file(new URL("../tokens.css", import.meta.url)).text();
const NAMES = ["chart-1", "chart-2", "chart-3", "chart-4"];

/** The `--chart-*` values of one scheme, from the `Charts (T52)` block. */
function chartColors(scheme: "dark" | "light"): Map<string, string> {
  const start = tokensCss.indexOf("/* Charts (T52) */");
  expect(start).toBeGreaterThan(-1);
  const section = tokensCss.slice(start);
  const selector = `:root[data-scheme="${scheme}"] {`;
  const at = section.indexOf(selector);
  expect(at).toBeGreaterThan(-1);
  const block = section.slice(at, section.indexOf("}", at));
  return new Map(
    [...block.matchAll(/--(chart-\d):\s*(#[0-9a-f]{6})\s*;/gi)].map((m) => [
      m[1] as string,
      (m[2] as string).toLowerCase(),
    ]),
  );
}

describe("chart tokens", () => {
  test("the dark set is also the default for :root", () => {
    const start = tokensCss.indexOf("/* Charts (T52) */");
    expect(tokensCss.slice(start)).toContain(':root,\n:root[data-scheme="dark"] {\n  --chart-1');
  });

  for (const scheme of ["dark", "light"] as const) {
    test(`${scheme}: --chart-1 to --chart-4 reach 3:1 on --surface-1 and --bg in all six themes`, () => {
      const colors = chartColors(scheme);
      expect([...colors.keys()]).toEqual(NAMES);
      const failures: string[] = [];
      for (const id of THEME_IDS) {
        for (const surface of ["surface-1", "bg"] as const) {
          for (const [name, value] of colors) {
            const ratio = contrast(value, THEMES[id][scheme][surface]);
            if (ratio < 3)
              failures.push(`${id} ${scheme} ${name} on ${surface}: ${ratio.toFixed(2)}`);
          }
        }
      }
      expect(failures).toEqual([]);
    });
  }

  test("six themes are checked", () => {
    expect(THEME_IDS).toHaveLength(6);
  });
});

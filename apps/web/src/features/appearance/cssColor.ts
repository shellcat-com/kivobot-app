// Reads one CSS colour from text, for a theme's custom CSS (cssAllow.ts). It knows hex,
// rgb(), rgba(), hsl(), hsla(), oklch(), and a short list of colour names. Anything else is
// not a colour here: var(), calc(), color-mix(), url(), `transparent`, `currentColor`, a
// list of values. The page gets the colour written out again by formatColor, never the
// text a theme brought.

/** Red, green, and blue from 0 to 255, and alpha from 0 to 1. */
export interface Rgba {
  r: number;
  g: number;
  b: number;
  a: number;
}

/** The basic colour names. Other names are refused, so the list stays easy to check. */
const NAMED: Record<string, string> = {
  black: "#000000",
  white: "#ffffff",
  red: "#ff0000",
  green: "#008000",
  blue: "#0000ff",
  yellow: "#ffff00",
  orange: "#ffa500",
  purple: "#800080",
  gray: "#808080",
  grey: "#808080",
  silver: "#c0c0c0",
  maroon: "#800000",
  olive: "#808000",
  lime: "#00ff00",
  aqua: "#00ffff",
  cyan: "#00ffff",
  teal: "#008080",
  navy: "#000080",
  fuchsia: "#ff00ff",
  magenta: "#ff00ff",
};

const NUMBER = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

/** A number with an optional unit from `units`. Null when it is anything else. */
function measure(part: string, units: string[]): { n: number; unit: string } | null {
  for (const unit of units) {
    if (unit !== "" && !part.endsWith(unit)) continue;
    const digits = unit === "" ? part : part.slice(0, -unit.length);
    if (NUMBER.test(digits)) return { n: Number.parseFloat(digits), unit };
  }
  return null;
}

function parseHex(text: string): Rgba | null {
  if (!/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(text)) return null;
  let h = text.slice(1);
  if (h.length <= 4) h = [...h].map((c) => c + c).join("");
  const at = (i: number) => Number.parseInt(h.slice(i, i + 2), 16);
  return { r: at(0), g: at(2), b: at(4), a: h.length === 8 ? at(6) / 255 : 1 };
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hue = ((h % 360) + 360) % 360;
  const k = (n: number) => (n + hue / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}

function oklchToRgb(l: number, c: number, h: number): [number, number, number] {
  const rad = (h * Math.PI) / 180;
  const a = c * Math.cos(rad);
  const b = c * Math.sin(rad);
  const l3 = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m3 = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s3 = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const linear = [
    4.0767416621 * l3 - 3.3077115913 * m3 + 0.2309699292 * s3,
    -1.2684380046 * l3 + 2.6097574011 * m3 - 0.3413193965 * s3,
    -0.0041960863 * l3 - 0.7034186147 * m3 + 1.707614701 * s3,
  ];
  const [r, g, bl] = linear.map((x) => {
    const v = x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055;
    return clamp(v, 0, 1) * 255;
  });
  return [r ?? 0, g ?? 0, bl ?? 0];
}

/** One colour, or null when the text is anything else. */
export function parseColor(value: string): Rgba | null {
  const text = value.trim().toLowerCase();
  if (text.startsWith("#")) return parseHex(text);
  if (Object.hasOwn(NAMED, text)) return parseHex(NAMED[text] ?? "");
  const fn = /^(rgba?|hsla?|oklch)\(\s*([0-9a-z.%+\-\s,/]*?)\s*\)$/.exec(text);
  if (!fn) return null;
  const kind = (fn[1] ?? "").replace(/a$/, "");
  const inner = fn[2] ?? "";
  let parts: string[];
  let alphaText: string | undefined;
  if (inner.includes(",")) {
    if (kind === "oklch" || inner.includes("/")) return null;
    const all = inner.split(",").map((p) => p.trim());
    if (all.length !== 3 && all.length !== 4) return null;
    parts = all.slice(0, 3);
    alphaText = all[3];
  } else {
    const halves = inner.split("/");
    if (halves.length > 2) return null;
    parts = (halves[0] ?? "").trim().split(/\s+/);
    alphaText = halves[1]?.trim();
  }
  if (parts.length !== 3) return null;
  let a = 1;
  if (alphaText !== undefined) {
    const m = measure(alphaText, ["%", ""]);
    if (!m) return null;
    a = clamp(m.unit === "%" ? m.n / 100 : m.n, 0, 1);
  }
  const [p0 = "", p1 = "", p2 = ""] = parts;
  if (kind === "rgb") {
    const channels = [p0, p1, p2].map((p) => {
      const m = measure(p, ["%", ""]);
      return m ? clamp(m.unit === "%" ? m.n * 2.55 : m.n, 0, 255) : null;
    });
    const [r, g, b] = channels;
    if (r == null || g == null || b == null) return null;
    return { r, g, b, a };
  }
  const hue = measure(kind === "hsl" ? p0 : p2, ["deg", ""]);
  if (!hue) return null;
  if (kind === "hsl") {
    const s = measure(p1, ["%", ""]);
    const l = measure(p2, ["%", ""]);
    if (!s || !l) return null;
    const [r, g, b] = hslToRgb(hue.n, clamp(s.n / 100, 0, 1), clamp(l.n / 100, 0, 1));
    return { r, g, b, a };
  }
  const light = measure(p0, ["%", ""]);
  const chroma = measure(p1, ["%", ""]);
  if (!light || !chroma) return null;
  const [r, g, b] = oklchToRgb(
    clamp(light.unit === "%" ? light.n / 100 : light.n, 0, 1),
    Math.max(0, chroma.unit === "%" ? chroma.n * 0.004 : chroma.n),
    hue.n,
  );
  return { r, g, b, a };
}

/** `#rrggbb`, whatever the alpha. */
export function toHex6(c: Rgba): string {
  const part = (n: number) =>
    Math.round(clamp(n, 0, 255))
      .toString(16)
      .padStart(2, "0");
  return `#${part(c.r)}${part(c.g)}${part(c.b)}`;
}

/** The colour as the page gets it: `#rrggbb`, or `rgb(r g b / a)` when it is see-through. */
export function formatColor(c: Rgba): string {
  if (c.a >= 1) return toHex6(c);
  const hex = parseHex(toHex6(c)) ?? c;
  return `rgb(${hex.r} ${hex.g} ${hex.b} / ${Math.round(c.a * 1000) / 1000})`;
}

/** `top` laid over the solid colour `under`, as a solid colour. */
export function over(top: Rgba, under: Rgba): Rgba {
  const blend = (t: number, u: number) => t * top.a + u * (1 - top.a);
  return { r: blend(top.r, under.r), g: blend(top.g, under.g), b: blend(top.b, under.b), a: 1 };
}

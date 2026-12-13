import {
  type SimpleIcon,
  siAirtable,
  siAsana,
  siAtlassian,
  siBox,
  siClickup,
  siCloudflare,
  siDropbox,
  siFigma,
  siGithub,
  siGmail,
  siGooglecalendar,
  siGoogledrive,
  siHubspot,
  siIntercom,
  siLinear,
  siNotion,
  siPagerduty,
  siSentry,
  siStripe,
  siSupabase,
  siTodoist,
  siTrello,
  siVercel,
  siWhatsapp,
  siX,
  siZapier,
} from "simple-icons";

// Brand glyphs from simple-icons (CC0), drawn as a square tile in the brand's colour with a
// light or dark glyph, whichever reads better. Named imports keep the bundle to these icons.

const ICONS: readonly SimpleIcon[] = [
  siAirtable,
  siAsana,
  siAtlassian,
  siBox,
  siClickup,
  siCloudflare,
  siDropbox,
  siFigma,
  siGithub,
  siGmail,
  siGooglecalendar,
  siGoogledrive,
  siHubspot,
  siIntercom,
  siLinear,
  siNotion,
  siPagerduty,
  siSentry,
  siStripe,
  siSupabase,
  siTodoist,
  siTrello,
  siVercel,
  siWhatsapp,
  siX,
  siZapier,
];

const BY_SLUG = new Map(ICONS.map((icon) => [icon.slug, icon]));

/** The slugs this build can draw. */
export const GLYPH_SLUGS: readonly string[] = [...BY_SLUG.keys()];

export const LIGHT_GLYPH = "#ffffff";
export const DARK_GLYPH = "#141414";

/** The tile is 128 units; the 24-unit glyph is drawn 66 units wide in the middle. */
const TILE = 128;
const GLYPH = 66;

/** WCAG relative luminance of a `#rrggbb` or `rrggbb` colour. */
export function luminance(hex: string): number {
  const value = hex.replace(/^#/, "");
  const channel = (i: number) => {
    const c = Number.parseInt(value.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}

export function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** The glyph colour for a tile: white, or near black when that reads better. */
export function glyphColor(tileHex: string): string {
  return contrast(tileHex, LIGHT_GLYPH) >= contrast(tileHex, DARK_GLYPH) ? LIGHT_GLYPH : DARK_GLYPH;
}

/** The tile as an SVG document, or null for a slug this build does not have. */
export function glyphTile(slug: string): string | null {
  const icon = BY_SLUG.get(slug);
  if (!icon || !/^[0-9a-f]{6}$/i.test(icon.hex)) return null;
  const tile = `#${icon.hex.toLowerCase()}`;
  const scale = GLYPH / 24;
  const offset = (TILE - GLYPH) / 2;
  // The path comes from the package, never from the network. Escape it anyway.
  const path = icon.path.replace(/[^0-9A-Za-z.,\- ]/g, "");
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${TILE} ${TILE}" width="${TILE}" height="${TILE}">` +
    `<rect width="${TILE}" height="${TILE}" fill="${tile}"/>` +
    `<path transform="translate(${offset} ${offset}) scale(${scale})" fill="${glyphColor(tile)}" d="${path}"/>` +
    "</svg>"
  );
}

// Dollar amounts for spending limits (T39).

/** "$4.10". */
export function dollars(usd: number, locale?: string): string {
  return new Intl.NumberFormat(locale ?? "en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(usd);
}

/**
 * What the user typed in a limit box: a number above 0, null for an empty box (no limit), or
 * "invalid". A leading $ and thousands commas are allowed.
 */
export function parseLimit(text: string, max = 100_000): number | null | "invalid" {
  const clean = text.trim().replace(/^\$/, "").replace(/,/g, "").trim();
  if (clean === "") return null;
  if (!/^\d+(\.\d{0,2})?$|^\.\d{1,2}$/.test(clean)) return "invalid";
  const n = Number(clean);
  if (!Number.isFinite(n) || n <= 0 || n > max) return "invalid";
  return Math.round(n * 100) / 100;
}

/** The text a limit box shows for a saved limit. */
export function limitText(usd: number | null): string {
  if (usd === null) return "";
  return Number.isInteger(usd) ? String(usd) : usd.toFixed(2);
}

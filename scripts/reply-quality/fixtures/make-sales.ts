// Makes sales.csv for task 9 of the reply quality test. Seeded, so every run writes the same
// file. The data is made up.
//
//   bun run scripts/reply-quality/fixtures/make-sales.ts          writes sales.csv
//   bun run scripts/reply-quality/fixtures/make-sales.ts --facts  prints the true answers
//
// What the file holds on purpose: 200 rows, 3 of them duplicates; 5 rows with no price; dates
// as 2026-03-04 and as 04/03/2026 (day first); stray spaces in some product names; 8 products;
// 12 months, December 2025 to November 2026.

import { join } from "node:path";

export const PRODUCTS = [
  { name: "Speckled Mug", price: 28, weight: 9 },
  { name: "Tall Latte Mug", price: 34, weight: 7 },
  { name: "Espresso Cup Set", price: 46, weight: 5 },
  { name: "Travel Tumbler", price: 39, weight: 4 },
  { name: "Matte Black Mug", price: 26, weight: 4 },
  { name: "Teapot", price: 72, weight: 2 },
  { name: "Saucer", price: 12, weight: 2 },
  { name: "Gift Box", price: 8, weight: 1 },
] as const;

const REGIONS = ["North", "South", "East", "West"] as const;

/** Rows per month, December 2025 first. Rising, so the trend is clear. */
const ROWS_PER_MONTH = [11, 12, 13, 14, 15, 16, 16, 17, 18, 20, 22, 23];

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SaleRow {
  date: string;
  product: string;
  units: number;
  unitPrice: number | null;
  region: string;
}

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

export function makeRows(seed = 45): SaleRow[] {
  const rand = mulberry32(seed);
  const pickProduct = () => {
    const total = PRODUCTS.reduce((s, p) => s + p.weight, 0);
    let r = rand() * total;
    for (const p of PRODUCTS) {
      r -= p.weight;
      if (r < 0) return p;
    }
    return PRODUCTS[0];
  };
  const rows: SaleRow[] = [];
  ROWS_PER_MONTH.forEach((count, m) => {
    const year = m === 0 ? 2025 : 2026;
    const month = m === 0 ? 12 : m;
    for (let i = 0; i < count; i++) {
      const p = pickProduct();
      const day = 1 + Math.floor(rand() * 28);
      const slash = rand() < 0.3;
      const date = slash
        ? `${pad(day)}/${pad(month)}/${year}`
        : `${year}-${pad(month)}-${pad(day)}`;
      const spaced = rand() < 0.12;
      rows.push({
        date,
        product: spaced ? ` ${p.name} ` : p.name,
        units: 1 + Math.floor(rand() * 6),
        unitPrice: p.price,
        region: REGIONS[Math.floor(rand() * REGIONS.length)] ?? "North",
      });
    }
  });
  // 197 rows so far. Five lose their price, then three are repeated: 200 in all.
  for (const at of [17, 58, 96, 141, 183]) {
    const row = rows[at];
    if (row) row.unitPrice = null;
  }
  for (const at of [24, 102, 170]) {
    const row = rows[at];
    if (row) rows.splice(at + 1, 0, { ...row });
  }
  return rows;
}

export function toCsv(rows: SaleRow[]): string {
  const lines = ["date,product,units,unit_price,region"];
  for (const r of rows) {
    lines.push(`${r.date},${r.product},${r.units},${r.unitPrice ?? ""},${r.region}`);
  }
  return `${lines.join("\n")}\n`;
}

/** The true answers after cleaning: duplicates dropped, names trimmed, rows with no price left out. */
export function facts(rows: SaleRow[]) {
  const seen = new Set<string>();
  const clean: SaleRow[] = [];
  for (const r of rows) {
    const key = JSON.stringify(r);
    if (seen.has(key)) continue;
    seen.add(key);
    clean.push({ ...r, product: r.product.trim() });
  }
  const byProduct = new Map<string, number>();
  const byMonth = new Map<string, number>();
  for (const r of clean) {
    if (r.unitPrice === null) continue;
    const revenue = r.units * r.unitPrice;
    byProduct.set(r.product, (byProduct.get(r.product) ?? 0) + revenue);
    const iso = r.date.includes("/")
      ? `${r.date.slice(6, 10)}-${r.date.slice(3, 5)}`
      : r.date.slice(0, 7);
    byMonth.set(iso, (byMonth.get(iso) ?? 0) + revenue);
  }
  const top = [...byProduct.entries()].sort((a, b) => b[1] - a[1]);
  const months = [...byMonth.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  return { rows: clean.length, top, months };
}

if (import.meta.main) {
  const rows = makeRows();
  if (process.argv.includes("--facts")) {
    console.log(JSON.stringify(facts(rows), null, 2));
  } else {
    const out = join(import.meta.dir, "sales.csv");
    await Bun.write(out, toCsv(rows));
    console.log(`make-sales: wrote ${rows.length} rows to ${out}`);
  }
}

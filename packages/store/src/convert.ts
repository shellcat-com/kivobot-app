// Conversions at the store's edge: ISO strings in the entities, integer milliseconds in
// the database, and JSON text for nested values.

export function toMs(iso: string): number;
export function toMs(iso: string | null): number | null;
export function toMs(iso: string | null): number | null {
  if (iso === null) return null;
  const value = Date.parse(iso);
  if (Number.isNaN(value)) throw new Error(`not an ISO time: ${iso}`);
  return value;
}

export function toIso(ms: number): string;
export function toIso(ms: number | null): string | null;
export function toIso(ms: number | null): string | null {
  return ms === null ? null : new Date(ms).toISOString();
}

export function toJson(value: unknown): string {
  return JSON.stringify(value);
}

export function toJsonOrNull(value: unknown): string | null {
  return value === null || value === undefined ? null : JSON.stringify(value);
}

export function fromJson<T>(text: string): T {
  return JSON.parse(text) as T;
}

export function fromJsonOrNull<T>(text: string | null): T | null {
  return text === null ? null : (JSON.parse(text) as T);
}

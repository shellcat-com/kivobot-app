import { useSyncExternalStore } from "react";

// The three width classes of master plan 8.11.

export type WidthClass = "wide" | "medium" | "narrow";

export const WIDE_MIN = 1200;
export const MEDIUM_MIN = 840;

export function widthClassFor(width: number): WidthClass {
  if (width >= WIDE_MIN) return "wide";
  if (width >= MEDIUM_MIN) return "medium";
  return "narrow";
}

function read(): WidthClass {
  if (typeof globalThis.matchMedia !== "function") return "wide";
  if (globalThis.matchMedia(`(min-width: ${WIDE_MIN}px)`).matches) return "wide";
  if (globalThis.matchMedia(`(min-width: ${MEDIUM_MIN}px)`).matches) return "medium";
  return "narrow";
}

function subscribe(onChange: () => void): () => void {
  if (typeof globalThis.matchMedia !== "function") return () => {};
  const queries = [WIDE_MIN, MEDIUM_MIN].map((w) => globalThis.matchMedia(`(min-width: ${w}px)`));
  for (const q of queries) q.addEventListener("change", onChange);
  return () => {
    for (const q of queries) q.removeEventListener("change", onChange);
  };
}

export function useWidthClass(): WidthClass {
  return useSyncExternalStore(subscribe, read, () => "wide");
}

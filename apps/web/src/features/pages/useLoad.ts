import { useEffect, useState } from "react";

// One load that can fail and be tried again (M2, T50). The view shows a skeleton while it runs
// (after 200 ms, through the skeleton's own delay) and the reason with Try again when it fails.

export type Load<T> =
  | { state: "loading" }
  | { state: "ready"; value: T }
  | { state: "failed"; reason: string };

export function useLoad<T>(
  load: ((signal: AbortSignal) => Promise<T>) | null,
  keys: readonly unknown[],
): { result: Load<T>; retry(): void } {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Load<T>>({ state: "loading" });
  // biome-ignore lint/correctness/useExhaustiveDependencies: `keys` names what the load reads.
  useEffect(() => {
    if (!load) return;
    const controller = new AbortController();
    setResult({ state: "loading" });
    load(controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setResult({ state: "ready", value });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setResult({
          state: "failed",
          reason: error instanceof Error ? error.message : String(error),
        });
      },
    );
    return () => controller.abort();
  }, [...keys, attempt, load === null]);
  return { result, retry: () => setAttempt((n) => n + 1) };
}

/** True from `px` wide up, following the window. */
export function useMinWidth(px: number): boolean {
  const query = `(min-width: ${px}px)`;
  const read = () => typeof matchMedia === "function" && matchMedia(query).matches;
  const [on, setOn] = useState(read);
  useEffect(() => {
    if (typeof matchMedia !== "function") return;
    const list = matchMedia(query);
    const change = () => setOn(list.matches);
    change();
    list.addEventListener("change", change);
    return () => list.removeEventListener("change", change);
  }, [query]);
  return on;
}

/** True when the user asked for less motion. */
export function reducedMotion(): boolean {
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

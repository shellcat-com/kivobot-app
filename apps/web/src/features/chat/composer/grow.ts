import { type RefObject, useEffect, useLayoutEffect, useState } from "react";

// The message box grows with its text up to a cap, then scrolls inside (T47). The cap is
// 40 % of the visible window's height, and never less than six lines on a short window.

/** The share of the window's height the text may take before it scrolls. */
export const GROW_SHARE = 0.4;
/** On a short window the cap is still at least this many lines. */
export const MIN_CAP_LINES = 6;

/** The tallest the text area may grow, in px: 40 % of the window, at least six lines. */
export function growCap(viewportHeight: number, lineHeight: number, padding: number): number {
  return Math.max(viewportHeight * GROW_SHARE, lineHeight * MIN_CAP_LINES + padding);
}

/** The height to set and whether the text scrolls, from the text's full height. */
export function fitHeight(
  contentHeight: number,
  cap: number,
): { height: number; scrolls: boolean } {
  return { height: Math.min(contentHeight, cap), scrolls: contentHeight > cap };
}

/**
 * The height the user can see, as `dvh` means it: the visual viewport where the browser has
 * one, so a phone's keyboard and toolbars do not count. Else the window's height.
 */
export function visibleHeight(
  win: { innerHeight: number; visualViewport?: { height: number } | null } | undefined,
): number {
  if (!win) return 800;
  const visual = win.visualViewport?.height;
  return typeof visual === "number" && visual > 0 ? visual : win.innerHeight;
}

function viewportHeight(): number {
  return visibleHeight(typeof window === "undefined" ? undefined : window);
}

/**
 * Sizes a text area to its text, up to the cap. Height changes do not animate. While the
 * caret is at the end, the last line stays in view. It measures again when the window's
 * visible height changes and when the text area's width changes, since the lines wrap anew.
 */
export function useGrow(ref: RefObject<HTMLTextAreaElement | null>, text: string): void {
  const [height, setHeight] = useState(viewportHeight);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const onResize = () => setHeight(viewportHeight());
    window.addEventListener("resize", onResize);
    window.visualViewport?.addEventListener("resize", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.visualViewport?.removeEventListener("resize", onResize);
    };
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    // Only the width counts: this hook sets the height itself.
    const observer = new ResizeObserver((entries) => {
      const next = entries[0]?.contentRect.width;
      if (typeof next === "number") setWidth(Math.round(next));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    void text;
    void width;
    const style = getComputedStyle(el);
    const line = Number.parseFloat(style.lineHeight) || 20;
    const padding = Number.parseFloat(style.paddingTop) + Number.parseFloat(style.paddingBottom);
    const atEnd = el.selectionEnd === el.value.length;
    const before = el.scrollTop;
    el.style.height = "auto";
    const fit = fitHeight(el.scrollHeight, growCap(height, line, padding));
    el.style.height = `${fit.height}px`;
    el.style.overflowY = fit.scrolls ? "auto" : "hidden";
    el.scrollTop = atEnd && document.activeElement === el ? el.scrollHeight : before;
  }, [ref, text, height, width]);
}

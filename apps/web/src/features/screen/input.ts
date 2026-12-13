import type { ScreenInput } from "@kivobot/contracts";

// How the user's pointer and keys on the Screen tab become `screen.input` (M2, T42). Points
// are fractions of the frame, so the daemon can map them to the page at any panel width.

export interface Box {
  left: number;
  top: number;
  width: number;
  height: number;
}

const clamp = (n: number) => Math.min(1, Math.max(0, n));

/** Where a pointer is on the frame, from 0 to 1 across and down. null outside it. */
export function pointOnFrame(
  box: Box,
  clientX: number,
  clientY: number,
): { x: number; y: number } | null {
  if (box.width <= 0 || box.height <= 0) return null;
  const x = (clientX - box.left) / box.width;
  const y = (clientY - box.top) / box.height;
  if (x < 0 || x > 1 || y < 0 || y > 1) return null;
  return { x: clamp(x), y: clamp(y) };
}

const NAMED = new Set([
  "Enter",
  "Backspace",
  "Delete",
  "Escape",
  "ArrowUp",
  "ArrowDown",
  "ArrowLeft",
  "ArrowRight",
  "Home",
  "End",
  "PageUp",
  "PageDown",
  "Insert",
  ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
]);

interface KeyLike {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

/**
 * A key the page should get, or null for one it should not: Tab and Shift+Tab move focus out
 * of the page view as usual, so the keyboard is never trapped there. A plain character is text;
 * anything with Control, Option, or Command is a key press such as "Meta+a".
 */
export function keyInput(event: KeyLike): ScreenInput | null {
  const { key } = event;
  if (key === "Tab" || key === "Unidentified" || key === "Dead") return null;
  if (["Shift", "Control", "Alt", "Meta", "CapsLock"].includes(key)) return null;
  const chord = event.ctrlKey || event.metaKey || event.altKey;
  if (key.length === 1 && !chord) return { kind: "text", text: key };
  if (key.length !== 1 && !NAMED.has(key)) return null;
  const mods = [
    event.ctrlKey ? "Control" : null,
    event.altKey ? "Alt" : null,
    event.metaKey ? "Meta" : null,
    event.shiftKey && key.length !== 1 ? "Shift" : null,
  ].filter((m): m is string => m !== null);
  return { kind: "key", key: [...mods, key === " " ? "Space" : key].join("+") };
}

/** The mouse button a DOM event names. */
export function buttonOf(button: number): "left" | "middle" | "right" {
  return button === 1 ? "middle" : button === 2 ? "right" : "left";
}

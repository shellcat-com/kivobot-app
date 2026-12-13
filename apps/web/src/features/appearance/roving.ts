import { type KeyboardEvent, useRef, useState } from "react";

// Keyboard for the scheme cards and the theme grid (T16 packet: "arrow keys move, Space or
// Enter chooses"). One card is in the tab order at a time. Arrows move focus, and Space or
// Enter picks the focused card. A click picks at once.

/**
 * Where focus goes for a key, or null when the key is not ours. Left and right wrap. In a
 * single row there is nothing above or below, so Up and Down act as Left and Right.
 */
export function moveIndex(
  key: string,
  index: number,
  count: number,
  columns: number,
): number | null {
  if (count <= 0) return null;
  const cols = Math.max(1, Math.min(columns, count));
  const oneRow = cols >= count;
  switch (key) {
    case "ArrowRight":
      return (index + 1) % count;
    case "ArrowLeft":
      return (index - 1 + count) % count;
    case "ArrowDown":
      if (oneRow) return (index + 1) % count;
      return index + cols < count ? index + cols : index;
    case "ArrowUp":
      if (oneRow) return (index - 1 + count) % count;
      return index - cols >= 0 ? index - cols : index;
    case "Home":
      return 0;
    case "End":
      return count - 1;
    default:
      return null;
  }
}

/** How many cards sit on the first row, read from the layout. */
function columnsOf(items: (HTMLElement | null)[]): number {
  const first = items[0];
  if (!first) return 1;
  const top = first.offsetTop;
  let n = 0;
  for (const item of items) {
    if (item && item.offsetTop === top) n += 1;
    else break;
  }
  return Math.max(1, n);
}

export function useRovingRadio<T extends string>(options: {
  values: readonly T[];
  value: T;
  onChoose: (value: T) => void;
}) {
  const refs = useRef<(HTMLElement | null)[]>([]);
  const [focused, setFocused] = useState<number | null>(null);
  const chosen = Math.max(0, options.values.indexOf(options.value));
  const stop = focused ?? chosen;

  const itemProps = (index: number) => {
    const value = options.values[index] as T;
    return {
      ref: (el: HTMLElement | null) => {
        refs.current[index] = el;
      },
      role: "radio" as const,
      "aria-checked": value === options.value,
      tabIndex: index === stop ? 0 : -1,
      onFocus: () => setFocused(index),
      onBlur: () => setFocused(null),
      onClick: () => options.onChoose(value),
      onKeyDown: (e: KeyboardEvent) => {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          options.onChoose(value);
          return;
        }
        const next = moveIndex(e.key, index, options.values.length, columnsOf(refs.current));
        if (next === null) return;
        e.preventDefault();
        refs.current[next]?.focus();
      },
    };
  };

  return { itemProps };
}

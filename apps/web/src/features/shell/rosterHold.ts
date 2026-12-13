import { useEffect, useRef } from "react";
import { create } from "zustand";
import { holdSections, type RosterSections } from "./roster";

// The roster's order is held while the pointer is over it or keyboard focus is in it
// (DESIGN.md: a list never moves an item under the pointer or focus). The roster sets the two
// flags here, and everything that follows the roster's order reads them: the roster itself
// and the mod+1 to mod+9 shortcuts.

/** A pointer that has not moved over the roster for this long holds nothing any more. */
export const POINTER_HOLD_MS = 10_000;

const useHold = create<{ pointer: boolean; focus: boolean }>()(() => ({
  pointer: false,
  focus: false,
}));

let release: ReturnType<typeof setTimeout> | null = null;

/**
 * The pointer entered or moved over the roster (true), or left it (false). A pointer that
 * rests there lets go after `ms`, so a bot that starts to need the user is never kept out of
 * Needs you for long.
 */
export function rosterPointer(over: boolean, ms = POINTER_HOLD_MS): void {
  if (release !== null) clearTimeout(release);
  release = over
    ? setTimeout(() => {
        release = null;
        useHold.setState({ pointer: false });
      }, ms)
    : null;
  if (useHold.getState().pointer !== over) useHold.setState({ pointer: over });
}

/** Keyboard focus is in the roster, or it left. */
export function rosterFocus(inside: boolean): void {
  if (useHold.getState().focus !== inside) useHold.setState({ focus: inside });
}

/** Lets the order go. For when the roster leaves the screen. */
export function releaseRoster(): void {
  rosterPointer(false);
  rosterFocus(false);
}

/** True while the roster's order is held. For tests. */
export function rosterHeld(): boolean {
  const { pointer, focus } = useHold.getState();
  return pointer || focus;
}

/**
 * `live` in the order the roster shows: held in place while the pointer or keyboard focus is
 * on the roster (holdSections), live otherwise. A change of `resetKey` (the search text) shows
 * the live order at once.
 */
export function useHeldSections(live: RosterSections, resetKey: string): RosterSections {
  const held = useHold((s) => s.pointer || s.focus);
  const shown = useRef<{ sections: RosterSections; key: string } | null>(null);
  const before = shown.current;
  const sections =
    held && before !== null && before.key === resetKey ? holdSections(before.sections, live) : live;
  useEffect(() => {
    shown.current = { sections, key: resetKey };
  });
  return sections;
}

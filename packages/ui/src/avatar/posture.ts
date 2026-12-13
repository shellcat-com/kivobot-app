// How each state looks (master plan section 9): the flap's position, the figure's lean, and
// the badge. Motion only adds to this; with motion off the posture and badge stay.

import type { FoldDrawing } from "./folds.ts";
import type { BotState } from "./types.ts";

export type BadgeKind = "none" | "dots" | "turning" | "question" | "pause" | "check" | "alert";

export interface Posture {
  /** Flap angle in degrees. */
  flap: number;
  /** Whole-figure turn in degrees, around the base. */
  lean: number;
  /** Vertical squash for "folded flat". 1 is upright. */
  squash: number;
  /** 1 or 0.5 for offline. */
  opacity: number;
  badge: BadgeKind;
}

export function postureFor(state: BotState, drawing: FoldDrawing): Posture {
  const p = drawing.flap.postures;
  switch (state) {
    case "idle":
      return { flap: 0, lean: 0, squash: 1, opacity: 1, badge: "none" };
    case "thinking":
      return { flap: p.half, lean: 0, squash: 1, opacity: 1, badge: "dots" };
    case "working":
      return { flap: p.raised, lean: 0, squash: 1, opacity: 1, badge: "turning" };
    case "waiting_approval":
    case "waiting_user":
      return { flap: p.half, lean: -9, squash: 1, opacity: 1, badge: "question" };
    case "blocked":
      return { flap: p.droop, lean: 0, squash: 1, opacity: 1, badge: "pause" };
    case "done":
      return { flap: 0, lean: 0, squash: 1, opacity: 1, badge: "check" };
    case "error":
      return { flap: p.droop / 2, lean: 13, squash: 1, opacity: 1, badge: "alert" };
    case "offline":
      return { flap: 0, lean: 0, squash: 0.62, opacity: 0.5, badge: "none" };
  }
}

/** How far the flap swings while thinking or working, in degrees. */
export function swayFor(drawing: FoldDrawing): number {
  const p = drawing.flap.postures;
  const span = p.raised - p.half;
  return span === 0 ? -6 : span * 0.8;
}

// The twelve paper folds as data (master plan 8.4, DESIGN.md "Avatars: paper folds").
// Each fold is two to four flat facets in two tones, plus one flap that moves. There are two
// drawings: `full` on a 96 grid for 32 px and up, and `small` on a 24 grid for 24 px, where
// every point is on a whole pixel and every feature is at least 2 px.

import type { AvatarShape } from "./types.ts";

export type Tone = "hi" | "lo";

export interface Facet {
  /** SVG polygon points in the drawing's grid. */
  points: string;
  tone: Tone;
}

/** Flap angle in degrees for each posture. Positive is clockwise. */
export interface FlapPostures {
  /** Thinking: half raised. */
  half: number;
  /** Working: raised. */
  raised: number;
  /** Blocked: drooped. */
  droop: number;
}

export interface Flap {
  facets: Facet[];
  /** The hinge the flap turns on, in the drawing's grid. */
  hinge: [number, number];
  postures: FlapPostures;
  /** Draw the flap behind the body instead of in front. */
  behind?: boolean;
}

export interface FoldDrawing {
  /** Grid size: 96 or 24. */
  grid: number;
  body: Facet[];
  flap: Flap;
  /** Extra turn applied to the whole drawing, for folds that sit at an angle. */
  turn?: number;
}

export interface Fold {
  shape: AvatarShape;
  /** What moves, in words. */
  flapName: string;
  full: FoldDrawing;
  small: FoldDrawing;
}

const f = (points: string, tone: Tone): Facet => ({ points, tone });

export const FOLDS: Record<AvatarShape, Fold> = {
  crane: {
    shape: "crane",
    flapName: "right wing",
    full: {
      grid: 96,
      body: [
        f("48,16 34,22 44,26 38,60 58,60", "hi"),
        f("38,60 58,60 48,74", "lo"),
        f("40,58 4,26 46,44", "lo"),
      ],
      flap: {
        facets: [f("56,58 92,24 50,44", "hi")],
        hinge: [53, 52],
        postures: { half: -10, raised: -22, droop: 22 },
      },
    },
    small: {
      grid: 24,
      body: [
        f("12,3 8,5 11,6 10,15 14,15", "hi"),
        f("10,15 14,15 12,19", "lo"),
        f("10,15 1,6 12,11", "lo"),
      ],
      flap: {
        facets: [f("14,15 23,6 12,11", "hi")],
        hinge: [13, 13],
        postures: { half: -10, raised: -22, droop: 22 },
      },
    },
  },

  fox: {
    shape: "fox",
    flapName: "right ear",
    full: {
      grid: 96,
      body: [
        f("12,12 38,34 48,34 48,84 12,46", "hi"),
        f("60,34 48,34 48,84 84,46 82,38", "lo"),
        f("40,70 48,70 48,84", "lo"),
      ],
      flap: {
        facets: [f("86,10 82,40 58,34", "hi")],
        hinge: [70, 37],
        postures: { half: -8, raised: -16, droop: 26 },
      },
    },
    small: {
      grid: 24,
      body: [f("3,3 10,9 12,9 12,21 3,12", "hi"), f("15,9 12,9 12,21 21,12 21,10", "lo")],
      flap: {
        facets: [f("22,2 21,10 14,9", "hi")],
        hinge: [17, 9],
        postures: { half: -8, raised: -16, droop: 26 },
      },
    },
  },

  boat: {
    shape: "boat",
    flapName: "front sail",
    full: {
      grid: 96,
      body: [f("44,8 44,56 12,56", "hi"), f("6,62 90,62 74,84 22,84", "lo")],
      flap: {
        facets: [f("52,18 52,56 80,56", "lo")],
        hinge: [52, 56],
        postures: { half: 6, raised: 12, droop: -14 },
      },
    },
    small: {
      grid: 24,
      body: [f("11,2 11,14 3,14", "hi"), f("1,16 23,16 19,21 5,21", "lo")],
      flap: {
        facets: [f("13,4 13,14 20,14", "lo")],
        hinge: [13, 14],
        postures: { half: 6, raised: 12, droop: -14 },
      },
    },
  },

  kite: {
    shape: "kite",
    flapName: "tail",
    full: {
      grid: 96,
      body: [f("44,4 14,34 44,76", "hi"), f("44,4 74,34 44,76", "lo")],
      flap: {
        facets: [f("42,74 46,74 66,84 58,94", "hi")],
        hinge: [44, 76],
        postures: { half: -14, raised: -28, droop: 24 },
      },
    },
    small: {
      grid: 24,
      body: [f("11,1 3,9 11,19", "hi"), f("11,1 19,9 11,19", "lo")],
      flap: {
        facets: [f("10,18 12,18 18,21 15,23", "hi")],
        hinge: [11, 19],
        postures: { half: -14, raised: -28, droop: 24 },
      },
    },
  },

  fan: {
    shape: "fan",
    flapName: "outer pleat",
    full: {
      grid: 96,
      body: [
        f("14,84 14,16 47,25", "hi"),
        f("14,84 47,25 72,48", "lo"),
        f("8,90 14,78 20,90", "lo"),
      ],
      flap: {
        facets: [f("14,84 72,48 82,84", "hi")],
        hinge: [14, 84],
        postures: { half: -8, raised: -16, droop: 10 },
      },
    },
    small: {
      grid: 24,
      body: [f("4,21 4,3 12,6", "hi"), f("4,21 12,6 18,12", "lo"), f("2,23 4,19 6,23", "lo")],
      flap: {
        facets: [f("4,21 18,12 21,21", "hi")],
        hinge: [4, 21],
        postures: { half: -8, raised: -16, droop: 10 },
      },
    },
  },

  leaf: {
    shape: "leaf",
    flapName: "left half",
    full: {
      grid: 96,
      turn: 24,
      body: [f("48,8 72,40 66,66 48,80", "lo"), f("45,78 51,78 51,94 45,94", "lo")],
      flap: {
        facets: [f("48,8 24,40 30,66 48,80", "hi")],
        hinge: [48, 80],
        postures: { half: -6, raised: -12, droop: 8 },
      },
    },
    small: {
      grid: 24,
      body: [f("16,1 20,9 17,16 11,19", "lo"), f("10,18 12,19 9,23 7,22", "lo")],
      flap: {
        facets: [f("16,1 9,6 7,13 11,19", "hi")],
        hinge: [11, 19],
        postures: { half: -6, raised: -12, droop: 8 },
      },
    },
  },

  shell: {
    shape: "shell",
    flapName: "right rib",
    full: {
      grid: 96,
      body: [
        f("48,74 4,52 14,24 30,13", "hi"),
        f("48,74 30,13 48,9 66,13", "lo"),
        f("34,72 62,72 58,86 38,86", "lo"),
      ],
      flap: {
        facets: [f("48,74 66,13 82,24 92,52", "hi")],
        hinge: [48, 74],
        postures: { half: 6, raised: 12, droop: -6 },
      },
    },
    small: {
      grid: 24,
      body: [
        f("12,18 1,13 4,6 8,3", "hi"),
        f("12,18 8,3 12,2 16,3", "lo"),
        f("8,18 16,18 15,22 9,22", "lo"),
      ],
      flap: {
        facets: [f("12,18 16,3 20,6 23,13", "hi")],
        hinge: [12, 18],
        postures: { half: 6, raised: 12, droop: -6 },
      },
    },
  },

  whale: {
    shape: "whale",
    flapName: "tail",
    full: {
      grid: 96,
      body: [f("4,60 14,38 44,30 72,44", "hi"), f("4,60 72,44 68,64 48,80 16,76", "lo")],
      flap: {
        facets: [f("66,50 82,20 82,40 96,32 74,62", "hi")],
        hinge: [70, 54],
        postures: { half: -10, raised: -20, droop: 22 },
      },
    },
    small: {
      grid: 24,
      body: [f("1,15 4,9 11,7 18,11", "hi"), f("1,15 18,11 17,16 12,20 4,19", "lo")],
      flap: {
        facets: [f("16,12 20,5 20,10 24,8 18,16", "hi")],
        hinge: [17, 13],
        postures: { half: -10, raised: -20, droop: 22 },
      },
    },
  },

  swan: {
    shape: "swan",
    flapName: "wing",
    full: {
      grid: 96,
      body: [f("22,66 24,26 12,30 26,10 36,18 34,62", "hi"), f("18,64 88,52 72,82 30,82", "lo")],
      flap: {
        facets: [f("38,62 86,30 76,62", "hi")],
        hinge: [44, 62],
        postures: { half: -8, raised: -18, droop: 14 },
      },
    },
    small: {
      grid: 24,
      body: [f("5,17 6,7 2,8 6,2 10,4 9,16", "hi"), f("4,16 23,13 18,21 7,21", "lo")],
      flap: {
        facets: [f("10,15 22,7 19,15", "hi")],
        hinge: [11, 15],
        postures: { half: -8, raised: -18, droop: 14 },
      },
    },
  },

  peak: {
    shape: "peak",
    flapName: "flag",
    full: {
      grid: 96,
      body: [
        f("40,84 66,36 92,84", "lo"),
        f("4,84 34,20 34,84", "hi"),
        f("34,20 58,84 34,84", "lo"),
      ],
      flap: {
        facets: [f("32,22 32,4 36,4 52,10 36,16 36,22", "hi")],
        hinge: [34, 20],
        postures: { half: 8, raised: 16, droop: -20 },
        behind: true,
      },
    },
    small: {
      grid: 24,
      body: [f("10,21 17,9 23,21", "lo"), f("1,21 9,5 9,21", "hi"), f("9,5 15,21 9,21", "lo")],
      flap: {
        facets: [f("8,6 8,1 10,1 15,3 10,5 10,6", "hi")],
        hinge: [9, 5],
        postures: { half: 8, raised: 16, droop: -20 },
        behind: true,
      },
    },
  },

  gem: {
    shape: "gem",
    flapName: "crown",
    full: {
      grid: 96,
      body: [f("12,36 50,36 44,88", "lo"), f("84,36 50,36 44,88", "hi")],
      flap: {
        facets: [f("12,36 30,14 66,14 84,36", "hi")],
        hinge: [12, 36],
        postures: { half: -8, raised: -16, droop: 4 },
      },
    },
    small: {
      grid: 24,
      body: [f("3,9 13,9 11,22", "lo"), f("21,9 13,9 11,22", "hi")],
      flap: {
        facets: [f("3,9 8,3 16,3 21,9", "hi")],
        hinge: [3, 9],
        postures: { half: -8, raised: -16, droop: 4 },
      },
    },
  },

  star: {
    shape: "star",
    flapName: "right ray",
    full: {
      grid: 96,
      body: [
        f("46,2 56,40 46,50 36,40", "hi"),
        f("46,90 56,58 46,50 36,58", "hi"),
        f("4,50 36,40 46,50 36,58", "lo"),
      ],
      flap: {
        facets: [f("86,50 56,40 46,50 56,58", "lo")],
        hinge: [46, 50],
        postures: { half: -6, raised: -14, droop: 12 },
        behind: true,
      },
    },
    small: {
      grid: 24,
      body: [
        f("12,0 15,10 12,13 9,10", "hi"),
        f("12,23 15,15 12,13 9,15", "hi"),
        f("1,13 9,10 12,13 9,15", "lo"),
      ],
      flap: {
        facets: [f("22,13 15,10 12,13 15,15", "lo")],
        hinge: [12, 13],
        postures: { half: -6, raised: -14, droop: 12 },
        behind: true,
      },
    },
  },
};

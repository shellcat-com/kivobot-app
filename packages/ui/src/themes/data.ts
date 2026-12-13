// The six built-in themes (master plan 8.7) as data. A theme sets the twelve base tokens of
// 8.3 for each scheme. Everything else is derived from these in derive.ts.

import type { AvatarColor } from "../avatar/types.ts";

export type Scheme = "light" | "dark";

export const BASE_TOKENS = [
  "bg",
  "surface-1",
  "surface-2",
  "surface-3",
  "border",
  "text",
  "text-muted",
  "text-faint",
  "accent",
  "success",
  "warning",
  "danger",
] as const;
export type BaseToken = (typeof BASE_TOKENS)[number];
export type TokenSet = Record<BaseToken, string>;

export const THEME_IDS = ["kivo", "graphite", "moss", "canyon", "orchid", "paper"] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export interface Theme {
  id: ThemeId;
  name: string;
  character: string;
  dark: TokenSet;
  light: TokenSet;
}

export const THEMES: Record<ThemeId, Theme> = {
  kivo: {
    id: "kivo",
    name: "Kivo",
    character: "Deep slate blue with a teal accent",
    dark: {
      bg: "#0c1118",
      "surface-1": "#11171f",
      "surface-2": "#171f29",
      "surface-3": "#1f2834",
      border: "#29333f",
      text: "#e8eef5",
      "text-muted": "#9fb0c3",
      "text-faint": "#8a9db2",
      accent: "#5fd0cf",
      success: "#4cc38a",
      warning: "#f0b44c",
      danger: "#f0736a",
    },
    light: {
      bg: "#edf1f5",
      "surface-1": "#ffffff",
      "surface-2": "#f4f7f9",
      "surface-3": "#e5ebf0",
      border: "#d8e0e7",
      text: "#16202b",
      "text-muted": "#4f5e6e",
      "text-faint": "#586777",
      accent: "#0f7f80",
      success: "#1a784a",
      warning: "#8a5700",
      danger: "#be392f",
    },
  },
  graphite: {
    id: "graphite",
    name: "Graphite",
    character: "Neutral near-black with a violet accent",
    dark: {
      bg: "#0c0c0e",
      "surface-1": "#121215",
      "surface-2": "#18181c",
      "surface-3": "#212126",
      border: "#2b2b31",
      text: "#ececf0",
      "text-muted": "#a8a8b3",
      "text-faint": "#92929e",
      accent: "#a99bff",
      success: "#4cc38a",
      warning: "#f0b44c",
      danger: "#f0736a",
    },
    light: {
      bg: "#efeff2",
      "surface-1": "#ffffff",
      "surface-2": "#f6f6f8",
      "surface-3": "#e7e7ec",
      border: "#dadae0",
      text: "#18181c",
      "text-muted": "#52525e",
      "text-faint": "#61616d",
      accent: "#5e43cc",
      success: "#1a764a",
      warning: "#8a5700",
      danger: "#b8372d",
    },
  },
  moss: {
    id: "moss",
    name: "Moss",
    character: "Dark green-grey with a green accent",
    dark: {
      bg: "#0a0f0c",
      "surface-1": "#0f1612",
      "surface-2": "#151d18",
      "surface-3": "#1d2720",
      border: "#27322a",
      text: "#e6f0ea",
      "text-muted": "#a2b5a9",
      "text-faint": "#8ca093",
      accent: "#7ed69a",
      success: "#5cc9a0",
      warning: "#f0b44c",
      danger: "#f0736a",
    },
    light: {
      bg: "#ecf1ed",
      "surface-1": "#ffffff",
      "surface-2": "#f4f7f4",
      "surface-3": "#e3eae4",
      border: "#d5dfd7",
      text: "#15201a",
      "text-muted": "#4d5f54",
      "text-faint": "#56685d",
      accent: "#26703f",
      success: "#16725a",
      warning: "#8a5700",
      danger: "#b8372d",
    },
  },
  canyon: {
    id: "canyon",
    name: "Canyon",
    character: "Warm brown-grey with an orange accent",
    dark: {
      bg: "#100d0b",
      "surface-1": "#16120f",
      "surface-2": "#1d1814",
      "surface-3": "#26201b",
      border: "#312a23",
      text: "#f2ebe5",
      "text-muted": "#bbaea3",
      "text-faint": "#a3968b",
      accent: "#f0995a",
      success: "#4cc38a",
      warning: "#f0c24c",
      danger: "#f27a72",
    },
    light: {
      bg: "#f3eee9",
      "surface-1": "#fffdfb",
      "surface-2": "#f8f4f0",
      "surface-3": "#ebe3dc",
      border: "#ded4ca",
      text: "#241a14",
      "text-muted": "#62544a",
      "text-faint": "#6e6055",
      accent: "#a84b12",
      success: "#1a7448",
      warning: "#855a00",
      danger: "#b5302b",
    },
  },
  orchid: {
    id: "orchid",
    name: "Orchid",
    character: "Plum-grey with a pink accent",
    dark: {
      bg: "#100c14",
      "surface-1": "#16111b",
      "surface-2": "#1d1723",
      "surface-3": "#271f2d",
      border: "#312837",
      text: "#f1e9f5",
      "text-muted": "#bba9c6",
      "text-faint": "#a291ad",
      accent: "#f08cc4",
      success: "#4cc38a",
      warning: "#f0b44c",
      danger: "#f5776e",
    },
    light: {
      bg: "#f2edf4",
      "surface-1": "#fffdff",
      "surface-2": "#f8f4f9",
      "surface-3": "#eae2ed",
      border: "#ddd2e1",
      text: "#22172a",
      "text-muted": "#5e4f67",
      "text-faint": "#6b5b74",
      accent: "#a82d72",
      success: "#1a7448",
      warning: "#8a5700",
      danger: "#b8372d",
    },
  },
  paper: {
    id: "paper",
    name: "Paper",
    character: "Warm off-white in light, coffee in dark, with an ink-blue accent",
    dark: {
      bg: "#13100c",
      "surface-1": "#191510",
      "surface-2": "#201b15",
      "surface-3": "#29231c",
      border: "#342c23",
      text: "#f0e8dc",
      "text-muted": "#bdb09e",
      "text-faint": "#a69987",
      accent: "#93b2f2",
      success: "#5cc490",
      warning: "#f0b44c",
      danger: "#f0786a",
    },
    light: {
      bg: "#f2ecdf",
      "surface-1": "#fdfaf4",
      "surface-2": "#f7f2e8",
      "surface-3": "#e9e0cf",
      border: "#dcd1bd",
      text: "#231d15",
      "text-muted": "#5a4f42",
      "text-faint": "#65594b",
      accent: "#2b4f9e",
      success: "#1a6e45",
      warning: "#7f5200",
      danger: "#ad3328",
    },
  },
};

/**
 * Avatar colours, one body colour per scheme. Shared by all themes so a bot looks the same
 * in every theme. Dark bodies are bright; light bodies are deep enough for white text.
 */
export const BOT_BODIES: Record<Scheme, Record<AvatarColor, string>> = {
  dark: {
    ember: "#f2805a",
    amber: "#f2b84b",
    lime: "#a8d65e",
    mint: "#5fd6a4",
    teal: "#4cc9c0",
    sky: "#62b4f2",
    indigo: "#929bf7",
    violet: "#b893f2",
    rose: "#f286b2",
    slate: "#a2afc0",
  },
  light: {
    ember: "#bd4b25",
    amber: "#91600b",
    lime: "#4d7516",
    mint: "#1b7a55",
    teal: "#11736e",
    sky: "#1f68aa",
    indigo: "#4a52cc",
    violet: "#7448c2",
    rose: "#b8366f",
    slate: "#566679",
  },
};

/** Text on a bot's body colour. */
export const BOT_INK: Record<Scheme, string> = {
  dark: "#121820",
  light: "#ffffff",
};

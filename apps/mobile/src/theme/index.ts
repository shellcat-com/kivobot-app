// Visual tokens derived from DESIGN.md for React Native dark and light themes.

export type MobileThemeMode = "dark" | "light";

export interface MobilePalette {
  bg: string;
  surface1: string;
  surface2: string;
  surface3: string;
  border: string;
  ink: string;
  muted: string;
  accent: string;
  accentInk: string;
  success: string;
  warning: string;
  danger: string;
}

export const PALETTES: Record<MobileThemeMode, MobilePalette> = {
  dark: {
    bg: "#121214",
    surface1: "#18181B",
    surface2: "#202024",
    surface3: "#2A2A30",
    border: "#2E2E36",
    ink: "#F4F4F5",
    muted: "#A1A1AA",
    accent: "#E4E4E7",
    accentInk: "#121214",
    success: "#34D399",
    warning: "#FBBF24",
    danger: "#F87171",
  },
  light: {
    bg: "#FAF9F7",
    surface1: "#FFFFFF",
    surface2: "#F3F2EE",
    surface3: "#E7E5DF",
    border: "#DDDAD2",
    ink: "#18181B",
    muted: "#63636B",
    accent: "#18181B",
    accentInk: "#FAF9F7",
    success: "#059669",
    warning: "#D97706",
    danger: "#DC2626",
  },
};

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
} as const;

export const RADII = {
  sm: 8,
  md: 12,
  lg: 16,
  pill: 999,
} as const;

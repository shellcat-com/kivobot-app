import type { ComponentType } from "react";
import { create } from "zustand";

// The settings dialog's sections. Each one is a link on the left and a pane on the right.
// A later feature adds its own section from its `register.ts`:
//
//   registerSettingsPane({ id: "appearance", group: "app", order: 20, label: "Appearance",
//     icon: Palette, rows: ["Colour scheme", ...], component: AppearancePane });
//
// `rows` lists the titles of the pane's rows, so the search box can find them.

export type SettingsGroup = "app" | "agents" | "help";

export interface SettingsPaneEntry {
  id: string;
  group: SettingsGroup;
  /** Lower comes first inside its group. */
  order: number;
  label: string;
  icon: ComponentType<{ className?: string; strokeWidth?: number; "aria-hidden"?: boolean }>;
  /** Row titles the search box matches. */
  rows: string[];
  component: ComponentType;
}

const usePanes = create<Record<string, SettingsPaneEntry>>()(() => ({}));

export function registerSettingsPane(entry: SettingsPaneEntry): void {
  usePanes.setState({ [entry.id]: entry });
}

export const GROUP_ORDER: SettingsGroup[] = ["app", "agents", "help"];

export function sortedPanes(panes: Record<string, SettingsPaneEntry>): SettingsPaneEntry[] {
  return Object.values(panes).sort(
    (a, b) =>
      GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group) ||
      a.order - b.order ||
      a.label.localeCompare(b.label),
  );
}

/** The sections registered so far, in order. */
export function getSettingsPanes(): SettingsPaneEntry[] {
  return sortedPanes(usePanes.getState());
}

export function useSettingsPanes(): SettingsPaneEntry[] {
  const panes = usePanes();
  return sortedPanes(panes);
}

export function rowMatches(title: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  return q === "" || title.toLowerCase().includes(q);
}

/** The panes that have a row whose title matches. */
export function panesMatching(panes: SettingsPaneEntry[], query: string): SettingsPaneEntry[] {
  if (query.trim() === "") return panes;
  return panes.filter((p) => p.rows.some((r) => rowMatches(r, query)));
}

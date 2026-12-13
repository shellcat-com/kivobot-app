import type { Avatar } from "@kivobot/contracts";
import { defaultFilter } from "cmdk";
import { create } from "zustand";

// Commands other features add to the palette (master plan 8.8: every action is also in the
// command palette). A source is a hook, called while the palette is open:
//
//   registerCommands("menus", () => {
//     const bot = useBot(useShell((s) => s.selectedBotId));
//     return bot ? [{ id: "pin", group: "actions", label: "Pin bot", run: () => ... }] : [];
//   });

export type CommandGroup = "bots" | "actions" | "settings";

export interface PaletteCommand {
  id: string;
  group: CommandGroup;
  label: string;
  /** Extra words the filter matches. */
  keywords?: string[];
  /** Printed at the right, such as "mod+n". */
  shortcut?: string;
  /** Disabled while the daemon is unreachable. */
  needsDaemon?: boolean;
  disabled?: boolean;
  /** A bot's avatar, shown before the label. */
  avatar?: Avatar;
  run: () => void;
}

/**
 * The palette's match score. It reads the label and the extra words, never the item's
 * value, which holds the command's id (a bot's id would match letters no one can see).
 */
export function paletteScore(_value: string, search: string, keywords?: string[]): number {
  const [label = "", ...rest] = keywords ?? [];
  return defaultFilter(label, search, rest);
}

export type CommandSource = () => PaletteCommand[];

const useSources = create<Record<string, CommandSource>>()(() => ({}));

export function registerCommands(name: string, source: CommandSource): void {
  useSources.setState({ [name]: source });
}

export function useCommandSources(): CommandSource[] {
  return Object.values(useSources());
}

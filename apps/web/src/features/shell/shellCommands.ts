import type { Bot, Settings } from "@kivobot/contracts";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import type { PaletteCommand } from "./commands";
import { shell } from "./store";

/** The shell's own palette commands (master plan 8.8): Bots, Actions, Settings. */
export function shellCommands(input: {
  order: Bot[];
  selected: Bot | null;
  settings: Settings | null;
  hasBoard: boolean;
  hasPanel: boolean;
  sections: Array<{ id: string; label: string }>;
  setScheme: (scheme: "system" | "light" | "dark") => void;
  /** The roster's fold, when it can fold (not on a phone). */
  sidebar?: { collapsed: boolean; toggle: () => void } | null;
}): PaletteCommand[] {
  const out: PaletteCommand[] = input.order.map((bot, i) => ({
    id: `bot:${bot.id}`,
    group: "bots",
    label: bot.name,
    keywords: [bot.job ?? ""],
    shortcut: i < 9 ? `mod+${i + 1}` : undefined,
    avatar: bot.avatar,
    run: () => shell().openBot(bot.id),
  }));
  const bot = input.selected;
  out.push({
    id: "new-bot",
    group: "actions",
    label: t("shell.palette.newBot"),
    shortcut: "mod+n",
    needsDaemon: true,
    run: () => shell().setCreateBot(true),
  });
  if (input.hasBoard) {
    out.push({
      id: "board",
      group: "actions",
      label: t("shell.palette.board"),
      shortcut: "mod+b",
      run: () => shell().toggleBoard(),
    });
    const paused = input.settings?.paused ?? false;
    out.push({
      id: "pause-all",
      group: "actions",
      label: paused ? t("shell.palette.resumeAll") : t("shell.palette.pauseAll"),
      keywords: ["pause", "resume"],
      needsDaemon: true,
      run: () => {
        call("app.setSettings", { paused: !paused }).catch((e: unknown) =>
          shell().notify(
            t("shell.couldNotDo", { reason: e instanceof Error ? e.message : String(e) }),
          ),
        );
      },
    });
  }
  out.push({
    id: "providers",
    group: "actions",
    label: t("shell.palette.providers"),
    run: () => shell().openSettings("providers"),
  });
  if (bot) {
    if (input.hasPanel) {
      out.push({
        id: "details",
        group: "actions",
        label: t("shell.palette.details", { name: bot.name }),
        shortcut: "mod+i",
        run: () => shell().togglePanel(),
      });
    }
    out.push({
      id: "stop",
      group: "actions",
      label: t("shell.palette.stop", { name: bot.name }),
      shortcut: "mod+.",
      needsDaemon: true,
      disabled: !["thinking", "working", "waiting_approval", "waiting_user"].includes(
        bot.status.state,
      ),
      run: () => stopBot(bot.id),
    });
    out.push({
      id: "reset",
      group: "actions",
      label: t("shell.palette.reset", { name: bot.name }),
      keywords: ["new conversation", "/new"],
      needsDaemon: true,
      run: () => {
        call("bots.resetConversation", { id: bot.id })
          .then(() => shell().notify(t("shell.resetDone", { name: bot.name })))
          .catch((e: unknown) =>
            shell().notify(
              t("shell.couldNotDo", { reason: e instanceof Error ? e.message : String(e) }),
            ),
          );
      },
    });
    out.push({
      id: "delete",
      group: "actions",
      label: t("shell.palette.delete", { name: bot.name }),
      needsDaemon: true,
      run: () => shell().openDeleteBot(bot.id),
    });
  }
  if (input.sidebar) {
    const { collapsed, toggle } = input.sidebar;
    out.push({
      id: "sidebar",
      group: "actions",
      label: collapsed ? t("shell.palette.expandSidebar") : t("shell.palette.collapseSidebar"),
      keywords: ["sidebar", "roster", "rail"],
      shortcut: "mod+\\",
      run: toggle,
    });
  }
  out.push({
    id: "shortcuts",
    group: "actions",
    label: t("shell.palette.shortcuts"),
    shortcut: "mod+/",
    run: () => shell().setShortcuts(true),
  });
  for (const section of input.sections) {
    out.push({
      id: `settings:${section.id}`,
      group: "settings",
      label: t("shell.palette.settingsSection", { section: section.label }),
      shortcut: section.id === "general" ? "mod+," : undefined,
      run: () => shell().openSettings(section.id),
    });
  }
  for (const scheme of ["system", "light", "dark"] as const) {
    out.push({
      id: `scheme:${scheme}`,
      group: "settings",
      label: t(`shell.palette.scheme.${scheme}`),
      keywords: ["colour scheme", "color scheme", "theme"],
      run: () => input.setScheme(scheme),
    });
  }
  return out;
}

export function stopBot(botId: string): void {
  call("chat.stop", { botId }).catch((e: unknown) =>
    shell().notify(t("shell.couldNotDo", { reason: e instanceof Error ? e.message : String(e) })),
  );
}

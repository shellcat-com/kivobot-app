import { Button, Menu } from "@kivobot/ui";
import { BellRing, ChevronDown } from "lucide-react";
import { useState } from "react";
import { t } from "../../copy/en";
import { useBot } from "../../hooks";
import type { ItemRendererProps } from "../chat";
import { snooze } from "./actions";
import { CUSTOM_ICON, snoozeChoices } from "./labels";
import { menusUi, rowElement } from "./ui";

/**
 * The `back_from_snooze` note (master plan 4.19): the daemon's words, such as "Back from
 * snooze early: this needs you.", and "Snooze again" with the same choices as the menu.
 */
export function BackFromSnoozeNote({ item, context }: ItemRendererProps<"note">) {
  const bot = useBot(context.botId);
  const [now, setNow] = useState(() => new Date());
  return (
    <div
      data-testid="note"
      data-note={item.note}
      className="flex max-w-(--reading-width) flex-wrap items-center gap-x-3 gap-y-2 text-small text-muted"
    >
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <BellRing className="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
        <span className="min-w-0 [overflow-wrap:anywhere]">{item.text}</span>
      </span>
      {bot && !context.nested ? (
        <Menu.Root onOpenChange={(open) => open && setNow(new Date())}>
          <Menu.Trigger asChild>
            <Button
              variant="text"
              data-testid="snooze-again"
              icon={<ChevronDown className="size-4" strokeWidth={1.5} aria-hidden="true" />}
            >
              {t("menus.note.snoozeAgain")}
            </Button>
          </Menu.Trigger>
          <Menu.Content align="end" aria-label={t("menus.note.snoozeAgain")}>
            {snoozeChoices(now).map((choice) => (
              <Menu.Item
                key={choice.id}
                shortcut={choice.when}
                onSelect={() => void snooze(bot, choice.at, now)}
              >
                {choice.label}
              </Menu.Item>
            ))}
            <Menu.Separator />
            <Menu.Item
              icon={<CUSTOM_ICON className="size-4" strokeWidth={1.5} aria-hidden="true" />}
              onSelect={() => {
                const anchor = rowElement(bot.id);
                requestAnimationFrame(() => menusUi().openCustomSnooze(bot.id, anchor));
              }}
            >
              {t("menus.snooze.custom")}
            </Menu.Item>
          </Menu.Content>
        </Menu.Root>
      ) : null}
    </div>
  );
}

import type { Bot } from "@kivobot/contracts";
import { ContextMenu } from "@kivobot/ui";
import { t } from "../../copy/en";
import { copy } from "./actions";
import { COPY_IDS } from "./items";
import { COPY_ICONS } from "./labels";

const icon = (Icon: (typeof COPY_ICONS)[keyof typeof COPY_ICONS]) => (
  <Icon className="size-4" strokeWidth={1.5} aria-hidden="true" />
);

/**
 * The Copy submenu (master plan 4.18): Chat as Markdown, Last answer, Link to this bot,
 * Folder path, and Bot ID. A short notice confirms each copy.
 */
export function CopyMenu({ bot }: { bot: Bot }) {
  return (
    <>
      {COPY_IDS.map((id) => (
        <ContextMenu.Item
          key={id}
          data-testid={`copy-${id}`}
          icon={icon(COPY_ICONS[id])}
          onSelect={() => void copy(bot, id)}
        >
          {t(`menus.copyItem.${id}`)}
        </ContextMenu.Item>
      ))}
    </>
  );
}

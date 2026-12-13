import type { Bot } from "@kivobot/contracts";
import { BotAvatar, cn, Dialog } from "@kivobot/ui";
import { ChevronLeft, ChevronRight, type LucideIcon } from "lucide-react";
import { Fragment, type ReactNode, useState } from "react";
import { t } from "../../copy/en";
import { useBot } from "../../hooks";
import { useSlot } from "../shell/slots";
import { copy, runItem, snooze, wake } from "./actions";
import { COPY_IDS, menuGroups } from "./items";
import {
  COPY_ICONS,
  CUSTOM_ICON,
  ITEM_ICONS,
  isSnoozedNow,
  itemLabel,
  SUBMENU_ICONS,
  snoozeChoices,
  submenuLabel,
  WAKE_ICON,
} from "./labels";
import { SHEET_CLASS } from "./sheet";
import { focusRow, rowElement, type SheetPage, useMenusUi } from "./ui";
import { useIsWoken } from "./woken";

/**
 * The bot menu as a bottom sheet, below 840 px. The same items as the right-click menu. A
 * submenu (Snooze, Copy) opens as a second page with Back, so there is still one level.
 */
export function MenuSheet() {
  const botId = useMenusUi((s) => s.sheetBotId);
  const page = useMenusUi((s) => s.sheetPage);
  const setPage = useMenusUi((s) => s.setSheetPage);
  const close = useMenusUi((s) => s.closeSheet);
  const bot = useBot(botId);
  if (!bot) return null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (open) return;
        close();
        focusRow(bot.id);
      }}
      title={
        <span className="flex items-center gap-2">
          <BotAvatar shape={bot.avatar.shape} color={bot.avatar.color} size={24} animate={false} />
          {bot.name}
        </span>
      }
      closeLabel={t("menus.close")}
      className={SHEET_CLASS}
    >
      <div data-testid="bot-menu-sheet">
        <SheetBody bot={bot} page={page} setPage={setPage} close={close} />
      </div>
    </Dialog>
  );
}

export function SheetBody(props: {
  bot: Bot;
  page: SheetPage;
  setPage: (page: SheetPage) => void;
  close: () => void;
}) {
  const { bot, page, setPage, close } = props;
  const hasPanel = useSlot("panel") !== undefined;
  const woken = useIsWoken(bot.id);
  const [now] = useState(() => new Date());
  // An action leaves the sheet first, so a dialog it opens takes focus from the row.
  const run = (work: () => void) => {
    close();
    focusRow(bot.id);
    work();
  };

  if (page === "snooze") {
    return (
      <SheetPageView title={submenuLabel("snooze", woken)} onBack={() => setPage("main")}>
        {snoozeChoices(now).map((c) => (
          <SheetRow
            key={c.id}
            testId={`snooze-${c.id}`}
            label={c.label}
            detail={c.when}
            onClick={() => run(() => void snooze(bot, c.at, now))}
          />
        ))}
        <SheetRow
          testId="snooze-custom"
          icon={CUSTOM_ICON}
          label={t("menus.snooze.custom")}
          onClick={() =>
            run(() => {
              const anchor = rowElement(bot.id);
              requestAnimationFrame(() => useMenusUi.getState().openCustomSnooze(bot.id, anchor));
            })
          }
        />
        {isSnoozedNow(bot, now.getTime()) ? (
          <SheetRow
            testId="snooze-wake"
            icon={WAKE_ICON}
            label={t("menus.snooze.wake")}
            onClick={() => run(() => void wake(bot))}
          />
        ) : null}
      </SheetPageView>
    );
  }

  if (page === "copy") {
    return (
      <SheetPageView title={submenuLabel("copy", false)} onBack={() => setPage("main")}>
        {COPY_IDS.map((id) => (
          <SheetRow
            key={id}
            testId={`copy-${id}`}
            icon={COPY_ICONS[id]}
            label={t(`menus.copyItem.${id}`)}
            onClick={() => run(() => void copy(bot, id))}
          />
        ))}
      </SheetPageView>
    );
  }

  const groups = menuGroups(bot, { hasPanel });
  return (
    <div className="flex flex-col">
      {groups.map((group, index) => (
        <Fragment key={group.map((e) => e.id).join(",")}>
          {index > 0 ? <hr className="mx-1 my-1 h-px border-0 bg-border" /> : null}
          <ul className="flex flex-col">
            {group.map((entry) =>
              entry.kind === "item" ? (
                <SheetRow
                  key={entry.id}
                  testId={`bot-menu-${entry.id}`}
                  icon={ITEM_ICONS[entry.id]}
                  label={itemLabel(entry.id)}
                  danger={entry.id === "delete"}
                  onClick={() => run(() => runItem(bot, entry.id))}
                />
              ) : (
                <SheetRow
                  key={entry.id}
                  testId={`bot-menu-${entry.id}`}
                  icon={SUBMENU_ICONS[entry.id]}
                  label={submenuLabel(entry.id, woken)}
                  more
                  onClick={() => setPage(entry.id)}
                />
              ),
            )}
          </ul>
        </Fragment>
      ))}
    </div>
  );
}

function SheetPageView(props: { title: string; onBack: () => void; children: ReactNode }) {
  return (
    <div className="flex flex-col">
      <button
        type="button"
        onClick={props.onBack}
        className="flex min-h-(--menu-row-height) items-center gap-2 rounded-control px-2 text-body font-semibold hover:bg-surface-3"
      >
        <ChevronLeft className="size-4 text-muted" strokeWidth={1.5} aria-hidden="true" />
        <span className="sr-only">{t("menus.back")}: </span>
        {props.title}
      </button>
      <hr className="mx-1 my-1 h-px border-0 bg-border" />
      <ul className="flex flex-col">{props.children}</ul>
    </div>
  );
}

function SheetRow(props: {
  testId: string;
  label: string;
  icon?: LucideIcon;
  detail?: string;
  danger?: boolean;
  more?: boolean;
  onClick: () => void;
}) {
  const Icon = props.icon;
  return (
    <li>
      <button
        type="button"
        data-testid={props.testId}
        onClick={props.onClick}
        className={cn(
          "flex min-h-(--menu-row-height) w-full items-center gap-3 rounded-control px-2 text-left text-body hover:bg-surface-3",
          props.danger && "text-danger",
        )}
      >
        {Icon ? (
          <Icon
            className={cn("size-4 shrink-0", props.danger ? "text-danger" : "text-muted")}
            strokeWidth={1.5}
            aria-hidden="true"
          />
        ) : null}
        <span className="min-w-0 flex-1 truncate">{props.label}</span>
        {props.detail ? (
          <span className="shrink-0 text-caption text-faint tabular-nums">{props.detail}</span>
        ) : null}
        {props.more ? (
          <ChevronRight className="size-4 text-muted" strokeWidth={1.5} aria-hidden="true" />
        ) : null}
      </button>
    </li>
  );
}

import type { Bot } from "@kivobot/contracts";
import { BotAvatar, cn } from "@kivobot/ui";
import type { ReactNode } from "react";
import { t } from "../../copy/en";
import { useSettings } from "../../hooks";
import { rowLabel, rowPreview, rowStatus } from "./roster";
import { useSlot } from "./slots";
import { rosterTime } from "./time";

/** Wraps a row in the bot menu when that feature (T24) is there. */
export function WithBotMenu({ bot, children }: { bot: Bot; children: ReactNode }) {
  const Menu = useSlot("botMenu");
  return Menu ? <Menu bot={bot}>{children}</Menu> : children;
}

/**
 * A row's second line: a status while the bot works, waits, or needs you, else its last
 * message as a one-line preview, like a chat app.
 */
export function RowLine(props: { bot: Bot }) {
  const status = rowStatus(props.bot);
  if (status) {
    return (
      <span
        data-testid="row-status"
        data-tone={status.tone}
        className={cn(
          "flex min-w-0 items-center gap-1.5 text-small",
          status.tone === "needsYou" ? "font-medium text-warning" : "text-muted",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "inline-block size-1.5 shrink-0",
            status.tone === "needsYou" ? "rotate-45 bg-warning" : "rounded-full bg-accent",
          )}
        />
        <span className="min-w-0 truncate" title={status.text}>
          {status.text}
        </span>
      </span>
    );
  }
  const preview = rowPreview(props.bot);
  return (
    <span
      data-testid="row-preview"
      className={cn("min-w-0 truncate text-small", preview ? "text-muted" : "text-faint")}
      title={preview || undefined}
    >
      {preview || t("shell.noMessagesYet")}
    </span>
  );
}

/** One bot in the roster: avatar with live state, name, time, unread dot, one line. */
export function RosterRow(props: {
  bot: Bot;
  selected: boolean;
  dimmed?: boolean;
  now?: number;
  onOpen: (id: string) => void;
}) {
  const { bot, selected } = props;
  const { settings } = useSettings();
  const Mark = useSlot("rosterRowMark");
  const unread = bot.status.unread > 0;
  return (
    <WithBotMenu bot={bot}>
      <button
        type="button"
        data-testid="roster-row"
        data-bot-id={bot.id}
        aria-current={selected ? "page" : undefined}
        aria-label={rowLabel(bot, props.now)}
        onClick={() => props.onOpen(bot.id)}
        className={cn(
          "flex h-(--row-height) w-full min-w-0 items-center gap-3 rounded-card px-2 text-left",
          selected ? "bg-surface-3" : "hover:bg-surface-2",
          props.dimmed && "opacity-60",
        )}
      >
        <BotAvatar
          shape={bot.avatar.shape}
          color={bot.avatar.color}
          state={bot.status.state}
          size={40}
          animate={settings?.animateAvatars ?? true}
          className={selected ? "[--avatar-ring:var(--surface-3)]" : undefined}
        />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-baseline gap-2">
            <span
              className={cn("min-w-0 truncate text-body", unread ? "font-semibold" : "font-medium")}
            >
              {bot.name}
            </span>
            {Mark ? <Mark bot={bot} /> : null}
            <span className="ml-auto shrink-0 text-caption text-faint tabular-nums">
              {rosterTime(bot.lastActivityAt, props.now)}
            </span>
          </span>
          <span className="flex min-w-0 items-center gap-2">
            <RowLine bot={bot} />
            {unread ? (
              <span
                aria-hidden="true"
                data-testid="unread-dot"
                className="ml-auto size-2 shrink-0 rounded-full bg-fg"
              />
            ) : null}
          </span>
        </span>
      </button>
    </WithBotMenu>
  );
}

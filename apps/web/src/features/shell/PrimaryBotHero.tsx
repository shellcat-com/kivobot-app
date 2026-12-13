import type { Bot } from "@kivobot/contracts";
import { BotAvatar, cn } from "@kivobot/ui";
import { useSettings } from "../../hooks";
import { WithBotMenu } from "./RosterRow";
import { heroLabel, heroStatus } from "./roster";

/**
 * The primary bot at the top of the roster: a large avatar, the name, and what it is doing
 * (T48). Unlike the other rows it never shows the last message.
 */
export function PrimaryBotHero(props: {
  bot: Bot;
  selected: boolean;
  dimmed?: boolean;
  now?: number;
  onOpen: (id: string) => void;
}) {
  const { bot } = props;
  const { settings } = useSettings();
  const unread = bot.status.unread > 0;
  const status = heroStatus(bot, props.now);
  return (
    <WithBotMenu bot={bot}>
      <button
        type="button"
        data-testid="primary-bot"
        data-bot-id={bot.id}
        aria-current={props.selected ? "page" : undefined}
        aria-label={heroLabel(bot, props.now)}
        onClick={() => props.onOpen(bot.id)}
        className={cn(
          "mx-auto flex w-full min-w-0 flex-col items-center gap-1 rounded-card px-3 pt-3 pb-2",
          props.selected ? "bg-surface-3 [--avatar-ring:var(--surface-3)]" : "hover:bg-surface-2",
          props.dimmed && "opacity-60",
        )}
      >
        <BotAvatar
          shape={bot.avatar.shape}
          color={bot.avatar.color}
          state={bot.status.state}
          size={64}
          isPrimary
          animate={settings?.animateAvatars ?? true}
        />
        <span
          className={cn(
            "flex max-w-full min-w-0 items-center gap-1.5 text-body",
            unread ? "font-semibold" : "font-medium",
          )}
        >
          <span className="truncate">{bot.name}</span>
          {unread ? (
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-fg" />
          ) : null}
        </span>
        <span
          data-testid="hero-status"
          data-status={status.kind}
          data-tone={status.tone}
          title={status.text}
          className={cn(
            "flex max-w-full min-w-0 items-center gap-1.5 text-caption",
            status.tone === "needsYou" ? "font-medium text-warning" : "text-muted",
          )}
        >
          {status.tone === "quiet" ? null : (
            <span
              aria-hidden="true"
              className={cn(
                "inline-block size-1.5 shrink-0",
                status.tone === "needsYou" ? "rotate-45 bg-warning" : "rounded-full bg-accent",
              )}
            />
          )}
          <span className="min-w-0 truncate">{status.text}</span>
        </span>
      </button>
    </WithBotMenu>
  );
}

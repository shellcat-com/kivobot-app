import type { Bot } from "@kivobot/contracts";
import { BotAvatar, Button, cn } from "@kivobot/ui";
import { CircleAlert } from "lucide-react";
import { t } from "../../copy/en";
import { useConnections, useSettings } from "../../hooks";
import { providerName } from "../connections/status";
import { shortcutText } from "../shell/keys";
import { shell } from "../shell/store";
import { botIssue, useLastRun } from "./health";

/** "engine, model" for the header, or just the engine. */
export function engineModelLabel(bot: Bot, connectionName: string | null): string {
  const engine = connectionName ?? t("bots.header.noProvider");
  return bot.model ? `${engine}, ${bot.model}` : engine;
}

/**
 * The pill at the top of the chat: avatar, name, and a faint "engine, model". It opens the
 * details panel when that feature is there.
 */
export function BotHeaderPill(props: { bot: Bot; onOpenPanel?: () => void; panelOpen?: boolean }) {
  const { bot } = props;
  const { byId } = useConnections();
  const { settings } = useSettings();
  const connection = byId[bot.connectionId] ?? null;
  const label = engineModelLabel(bot, connection ? providerName(connection) : null);
  const body = (
    <>
      <BotAvatar
        shape={bot.avatar.shape}
        color={bot.avatar.color}
        state={bot.status.state}
        size={24}
        isPrimary={bot.isPrimary}
        animate={settings?.animateAvatars ?? true}
      />
      <span className="truncate text-body font-semibold">{bot.name}</span>
      <span className="truncate text-small text-faint">{label}</span>
    </>
  );
  const className =
    "flex min-w-0 max-w-full items-center gap-2 rounded-full bg-surface-2 py-1 pr-3 pl-1.5 [--avatar-ring:var(--surface-2)]";
  if (!props.onOpenPanel) {
    return (
      <div className={className} data-testid="bot-header-pill">
        {body}
      </div>
    );
  }
  return (
    <button
      type="button"
      data-testid="bot-header-pill"
      aria-expanded={props.panelOpen ?? false}
      aria-label={t("bots.header.openDetails", {
        name: bot.name,
        label,
        keys: shortcutText("mod+i"),
      })}
      onClick={props.onOpenPanel}
      className={cn(className, "hover:bg-surface-3 [&:hover]:[--avatar-ring:var(--surface-3)]")}
    >
      {body}
    </button>
  );
}

/** One line under the header when the bot cannot work, with the next step. */
export function BotIssueLine(props: { bot: Bot }) {
  const { byId } = useConnections();
  const lastRun = useLastRun(props.bot.id);
  const issue = botIssue(props.bot, byId[props.bot.connectionId] ?? null, lastRun);
  if (!issue) return null;
  return (
    <div
      role="status"
      data-testid="bot-issue"
      className="mx-auto flex w-full max-w-(--chat-width) items-start gap-2 rounded-card bg-surface-2 px-3 py-2 text-small"
    >
      <CircleAlert
        className="mt-0.5 size-4 shrink-0 text-warning"
        strokeWidth={1.5}
        aria-hidden="true"
      />
      <span className="min-w-0 flex-1 text-fg">{issue.text}</span>
      {issue.providers ? (
        <Button variant="text" className="-my-1" onClick={() => shell().openSettings("providers")}>
          {t("bots.issue.openProviders")}
        </Button>
      ) : null}
    </div>
  );
}

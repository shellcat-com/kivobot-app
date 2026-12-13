import type { BotMessageItem } from "@kivobot/contracts";
import { BotAvatar } from "@kivobot/ui";
import type { ReactNode } from "react";
import { timeLabel } from "../logic/format";
import { Markdown } from "../markdown";
import type { ChatRenderContext } from "../registry";

/**
 * A long or structured reply set as a document (T49): no tint and no box. Above it one line
 * with the bot's avatar at 24 px, its name, and the time. The text keeps the "{name}:" prefix
 * for screen readers, so the name in the line above is hidden from them.
 */
export function ReplyDocument(props: {
  item: BotMessageItem;
  context: ChatRenderContext;
  /** The still caret while the reply streams. */
  caret: ReactNode;
}) {
  const { item, context } = props;
  const bot = context.bot;
  return (
    <>
      <div data-testid="reply-header" className="flex items-center gap-2">
        {bot ? (
          <>
            <BotAvatar
              shape={bot.avatar.shape}
              color={bot.avatar.color}
              isPrimary={bot.isPrimary}
              size={24}
              animate={false}
            />
            <span aria-hidden="true" className="text-caption font-semibold text-fg">
              {bot.name}
            </span>
          </>
        ) : null}
        <time dateTime={item.createdAt} className="text-caption text-muted">
          {timeLabel(item.createdAt)}
        </time>
      </div>
      <div
        className="w-full max-w-(--reading-width) min-w-0 text-fg"
        aria-busy={item.streaming || undefined}
      >
        {bot ? <span className="sr-only">{bot.name}: </span> : null}
        <Markdown
          text={item.text}
          streaming={item.streaming}
          variant="document"
          idPrefix={item.id}
        />
        {props.caret}
      </div>
    </>
  );
}

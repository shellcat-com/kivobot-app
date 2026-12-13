import { t } from "../../copy/en";
import { timeLabel } from "../chat/logic/format";
import { MessageActions } from "../chat/messages/MessageActions";
import { UserMessage } from "../chat/messages/UserMessage";
import type { ItemRendererProps } from "../chat/registry";
import { MessageAttachments } from "./MessageAttachments";

/**
 * The user's message with its attachments above it (T37). A message with no attachments is
 * drawn as before. One with attachments and no text shows only the attachments.
 */
export function UserMessageWithAttachments(props: ItemRendererProps<"user_message">) {
  const { item, context } = props;
  const attachments = item.attachments ?? [];
  if (attachments.length === 0) return <UserMessage item={item} context={context} />;
  if (item.text.trim().length > 0) {
    return (
      // The column stretches its children, so the message's own 85% width limit reads the
      // full row, as it does without attachments.
      <div className="flex flex-col gap-1.5" data-testid="user-message-with-attachments">
        <MessageAttachments botId={item.botId} attachments={attachments} />
        <UserMessage item={item} context={context} />
      </div>
    );
  }
  return (
    <div data-testid="user-message" className="group/message flex flex-col items-end gap-1">
      <span className="sr-only">
        {t("chat.you")}, {timeLabel(item.createdAt)}
      </span>
      <MessageAttachments botId={item.botId} attachments={attachments} />
      <MessageActions item={item} context={context} align="end" />
    </div>
  );
}

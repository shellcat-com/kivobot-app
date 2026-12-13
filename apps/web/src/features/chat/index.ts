// The chat feature (task T08). ChatView is what the shell mounts in the chat column.
// Later tasks extend the chat through the registries below, without editing this folder.

import "./messages/MessageActions";

export { ChatView, type ChatViewProps } from "./ChatView";
export { ApprovalCard } from "./cards/ApprovalCard";
export type { CardVariant } from "./cards/CardFrame";
// Group chats (T41) draw their own chat from these parts.
export { PinnedCards } from "./cards/PinnedCards";
export { QuestionCard } from "./cards/QuestionCard";
export { type ComposerApi, composerApi } from "./composer/store";
export type { ChatHost } from "./host";
export { MessageActionButton } from "./messages/MessageActions";
export {
  type ChatRenderContext,
  type ItemRenderer,
  type ItemRendererProps,
  type MessageAction,
  type MessageActionProps,
  type MessageItem,
  type NoteRenderer,
  registerItemRenderer,
  registerMessageAction,
  registerNoteRenderer,
} from "./registry";
export { ItemList, renderItem } from "./renderItem";
export { revealItem, revealRun } from "./reveal";
export { isQuestion, type PendingCard, useGroupPendingCards } from "./state";
export {
  Transcript,
  type TranscriptChat,
  type TranscriptVariant,
} from "./transcript/Transcript";

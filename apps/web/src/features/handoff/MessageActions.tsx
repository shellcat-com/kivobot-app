import { Forward, Quote, RotateCcw } from "lucide-react";
import { useState } from "react";
import { t } from "../../copy/en";
import { type MessageAction, MessageActionButton, type MessageActionProps } from "../chat";
import { runAgain } from "../chat/state";
import { shell } from "../shell/store";
import { openHandOff, quoteForNote } from "./store";

// Three actions on the chat's message actions bar (master plan 8.10): Quote in reply,
// Hand off from here…, and Retry on a bot message. Copy is the chat's own.

const icon = "size-4";

/** The message as a Markdown quote, with a blank line after it for the reply. */
export function quoteText(text: string): string {
  return `${text
    .trim()
    .split("\n")
    .map((line) => (line.length > 0 ? `> ${line}` : ">"))
    .join("\n")}\n\n`;
}

function QuoteAction({ item, composer }: MessageActionProps) {
  return (
    <MessageActionButton
      label={t("handoff.actions.quote")}
      onClick={() => {
        composer.insert(quoteText(item.text));
        composer.focus();
      }}
    >
      <Quote className={icon} strokeWidth={1.5} aria-hidden="true" />
    </MessageActionButton>
  );
}

function HandOffAction({ item, context }: MessageActionProps) {
  return (
    <MessageActionButton
      label={t("handoff.actions.handOffFromHere")}
      onClick={() => openHandOff(context.botId, quoteForNote(item.text))}
    >
      <Forward className={icon} strokeWidth={1.5} aria-hidden="true" />
    </MessageActionButton>
  );
}

function RetryAction({ item }: MessageActionProps) {
  const [busy, setBusy] = useState(false);
  const runId = item.runId;
  if (runId === null) return null;
  return (
    <MessageActionButton
      label={t("handoff.actions.retry")}
      onClick={() => {
        if (busy) return;
        setBusy(true);
        runAgain(runId)
          .catch((e: unknown) =>
            shell().notify(
              t("handoff.actions.couldNotRetry", {
                reason: e instanceof Error ? e.message : String(e),
              }),
            ),
          )
          .finally(() => setBusy(false));
      }}
    >
      <RotateCcw className={icon} strokeWidth={1.5} aria-hidden="true" />
    </MessageActionButton>
  );
}

export const MESSAGE_ACTIONS: MessageAction[] = [
  { id: "quote", order: 10, Component: QuoteAction },
  { id: "handOffFromHere", order: 20, Component: HandOffAction },
  {
    id: "retry",
    order: 30,
    appliesTo: (item) => item.kind === "bot_message" && !item.streaming && item.runId !== null,
    Component: RetryAction,
  },
];

import { cn, IconButton } from "@kivobot/ui";
import { Check, Copy, RotateCcw } from "lucide-react";
import { type ReactNode, useState } from "react";
import { t } from "../../../copy/en";
import { useAppStore } from "../../../hooks";
import { shell } from "../../shell/store";
import { composerApi } from "../composer/store";
import {
  type ChatRenderContext,
  type MessageActionProps,
  type MessageItem,
  messageActionsFor,
  registerMessageAction,
  useRegistryVersion,
} from "../registry";
import { runAgain } from "../state";
import { useCopy } from "../useCopy";
import { selectCanTryAgain } from "./runInfo";

/** The shared look for a button on the message actions bar. */
export function MessageActionButton(props: {
  label: string;
  onClick: () => void;
  children: ReactNode;
  /** Says why the button cannot be used now, such as while KivoBot is offline. */
  disabledReason?: string;
  busy?: boolean;
}) {
  return (
    <IconButton
      label={props.label}
      onClick={props.onClick}
      disabled={props.disabledReason !== undefined}
      disabledReason={props.disabledReason}
      busy={props.busy}
    >
      {props.children}
    </IconButton>
  );
}

function CopyAction({ item }: MessageActionProps) {
  const { copied, failed, copy } = useCopy();
  const label = copied
    ? t("chat.actions.copied")
    : failed
      ? t("chat.actions.couldNotCopy")
      : t("chat.actions.copy");
  return (
    <MessageActionButton label={label} onClick={() => void copy(item.text)}>
      {copied ? (
        <Check className="size-4" strokeWidth={1.5} aria-hidden="true" />
      ) : (
        <Copy className="size-4" strokeWidth={1.5} aria-hidden="true" />
      )}
    </MessageActionButton>
  );
}

/**
 * Try again (T49): runs the same message once more. Only on the last reply of the bot's
 * latest run, and only while the bot is idle.
 */
function TryAgainAction({ item }: MessageActionProps) {
  const [busy, setBusy] = useState(false);
  const runId = item.runId;
  const shown = useAppStore((s) => selectCanTryAgain(s, item.id, runId));
  const online = useAppStore((s) => s.connection === "open");
  if (!shown || runId === null) return null;
  return (
    <MessageActionButton
      label={t("replies.tryAgain.label")}
      disabledReason={online ? undefined : t("chat.offlineReason")}
      busy={busy}
      onClick={() => {
        if (busy) return;
        setBusy(true);
        runAgain(runId)
          .catch((e: unknown) =>
            shell().notify(
              t("replies.tryAgain.failed", {
                reason: e instanceof Error ? e.message : String(e),
              }),
            ),
          )
          .finally(() => setBusy(false));
      }}
    >
      <RotateCcw className="size-4" strokeWidth={1.5} aria-hidden="true" />
    </MessageActionButton>
  );
}

registerMessageAction({ id: "copy", order: 0, Component: CopyAction });
registerMessageAction({
  id: "tryAgain",
  order: 5,
  appliesTo: (item) => item.kind === "bot_message" && !item.streaming && item.runId !== null,
  Component: TryAgainAction,
});

/**
 * Actions that Try again takes the place of: the hand-off feature's Retry, which showed on
 * every reply. Try again shows only where running the message again makes sense.
 */
const REPLACED = new Set(["retry"]);

/**
 * A small bar under a message. It shows on hover and on keyboard focus, and always on touch
 * screens. Later tasks add actions with `registerMessageAction`.
 */
export function MessageActions(props: {
  item: MessageItem;
  context: ChatRenderContext;
  align?: "start" | "end";
}) {
  useRegistryVersion();
  if (props.context.nested) return null;
  const actions = messageActionsFor(props.item).filter((a) => !REPLACED.has(a.id));
  if (actions.length === 0) return null;
  const composer = composerApi(props.context.botId);
  return (
    <div
      role="toolbar"
      aria-label={t("chat.actions.label")}
      className={cn(
        "flex h-8 gap-1 opacity-0 transition-opacity duration-(--duration-press) group-hover/message:opacity-100 group-focus-within/message:opacity-100 touch:opacity-100",
        props.align === "end" ? "justify-end" : "justify-start",
      )}
    >
      {actions.map(({ id, Component }) => (
        <Component key={id} item={props.item} context={props.context} composer={composer} />
      ))}
    </div>
  );
}

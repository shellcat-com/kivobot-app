import type { BotMessageItem } from "@kivobot/contracts";
import { cn } from "@kivobot/ui";
import { type CSSProperties, useRef } from "react";
import { t } from "../../../copy/en";
import { useAppStore } from "../../../hooks";
import { Markdown } from "../markdown";
import { type ChatRenderContext, useMessageAddOns } from "../registry";
import { nextLayout, type ReplyLayout } from "./layout";
import { MessageActions } from "./MessageActions";
import { ReplyDocument } from "./ReplyDocument";
import { RunFooter } from "./RunFooter";
import { runItemsOf } from "./runInfo";

/**
 * A bot's reply. Short replies are a bubble on the bot's soft colour; long or structured
 * ones are set as a document (`replyLayout`). While a reply streams it starts as a bubble
 * and switches once; it never switches back. Streaming text shows a still caret.
 */
export function BotMessage(props: { item: BotMessageItem; context: ChatRenderContext }) {
  const { item, context } = props;
  const layoutRef = useRef<ReplyLayout | null>(null);
  const layout = nextLayout(layoutRef.current, item.text);
  layoutRef.current = layout;
  // Add-ons (T52 Sources) sit under the run's last reply in the main chat, once it is whole.
  const addOns = useMessageAddOns();
  const lastOfRun = useAppStore(
    (s) => item.runId !== null && runItemsOf(s.items, item.runId).lastReplyId === item.id,
  );
  const showAddOns = lastOfRun && !item.streaming && !context.nested && !item.fromHelper;
  const caret = item.streaming ? (
    <span
      aria-hidden="true"
      className="mt-1 inline-block h-(--caret-height) w-(--caret-width) align-text-bottom bg-muted"
      title={t("chat.streaming", { name: context.bot?.name ?? "" })}
    />
  ) : null;
  const color = context.bot?.avatar.color;
  const tint: CSSProperties | undefined = color
    ? { backgroundColor: `var(--bot-${color}-soft)` }
    : undefined;
  return (
    <div
      data-testid="bot-message"
      data-streaming={item.streaming ? "true" : "false"}
      data-layout={layout}
      className={cn(
        "group/message flex flex-col items-start",
        layout === "document" ? "gap-2" : "gap-1",
      )}
    >
      {layout === "document" ? (
        <ReplyDocument item={item} context={context} caret={caret} />
      ) : (
        <div
          className="max-w-(--reading-width) min-w-0 rounded-card bg-surface-2 px-3 py-2 text-fg"
          style={tint}
          aria-busy={item.streaming || undefined}
        >
          {context.bot ? <span className="sr-only">{context.bot.name}: </span> : null}
          <Markdown text={item.text} streaming={item.streaming} />
          {caret}
        </div>
      )}
      {showAddOns
        ? addOns.map(({ id, Component }) => <Component key={id} item={item} context={context} />)
        : null}
      {item.streaming ? null : (
        <div className="flex min-w-0 flex-wrap items-center gap-x-3">
          {context.nested || item.fromHelper ? null : (
            <RunFooter itemId={item.id} runId={item.runId} />
          )}
          <MessageActions item={item} context={context} />
        </div>
      )}
    </div>
  );
}

import type { Item } from "@kivobot/contracts";
import { Bot } from "lucide-react";
import type { ReactNode } from "react";
import { t } from "../../copy/en";
import { ActivityGroup } from "./activity/ActivityGroup";
import { PlanCard } from "./activity/PlanCard";
import { ToolCard } from "./activity/ToolCard";
import { ApprovalCard } from "./cards/ApprovalCard";
import { QuestionCard } from "./cards/QuestionCard";
import { buildRows } from "./logic/rows";
import { BotMessage } from "./messages/BotMessage";
import { ReasoningRow } from "./messages/ReasoningRow";
import { UserMessage } from "./messages/UserMessage";
import { NoteRow } from "./notes/NoteRow";
import { type ChatRenderContext, type ItemRendererProps, itemRendererFor } from "./registry";

/** The plain row for a helper item until the helpers screens (T26) register theirs. */
function HelperLine({ item }: ItemRendererProps<"helper">) {
  return (
    <p data-testid="helper-item" className="flex items-center gap-2 text-small text-muted">
      <Bot className="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
      {t("chat.helperItem", { model: item.model ?? item.providerLabel, title: item.title })}
    </p>
  );
}

function builtIn(item: Item, context: ChatRenderContext): ReactNode {
  const card = context.nested ? "nested" : "inline";
  switch (item.kind) {
    case "user_message":
      return <UserMessage item={item} context={context} />;
    case "bot_message":
      return <BotMessage item={item} context={context} />;
    case "reasoning":
      return <ReasoningRow item={item} />;
    case "tool_call":
      return <ToolCard item={item} />;
    case "plan":
      return <PlanCard item={item} />;
    case "approval":
      return <ApprovalCard approvalId={item.approvalId} variant={card} />;
    case "question":
      return <QuestionCard questionId={item.questionId} variant={card} />;
    case "helper":
      return <HelperLine item={item} context={context} />;
    case "note":
      return <NoteRow item={item} context={context} />;
  }
}

/**
 * Draws one item the way the chat does. A renderer registered for the item's kind wins;
 * notes go through the note registry. Other features use this to draw items, as the helpers
 * screens do for a helper's work.
 */
export function renderItem(item: Item, context: ChatRenderContext): ReactNode {
  const Custom = itemRendererFor(item.kind);
  if (Custom) return <Custom item={item as never} context={context} />;
  return builtIn(item, context);
}

/**
 * A plain list of items, grouped the way the transcript groups them (tool calls collapse into
 * one activity line). Not virtualised: for short lists such as one helper's work.
 */
export function ItemList(props: { items: Item[]; context: ChatRenderContext }) {
  const rows = buildRows(props.items);
  return (
    <div className="flex flex-col gap-3">
      {rows.map((row) =>
        row.type === "day" ? null : row.type === "activity" ? (
          <ActivityGroup key={row.key} tools={row.tools} />
        ) : (
          <div key={row.key}>{renderItem(row.item, props.context)}</div>
        ),
      )}
    </div>
  );
}

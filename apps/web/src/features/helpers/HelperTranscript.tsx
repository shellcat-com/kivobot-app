import type { HelperItem } from "@kivobot/contracts";
import { Button, Skeleton } from "@kivobot/ui";
import { useMemo } from "react";
import { t } from "../../copy/en";
import { type ChatRenderContext, ItemList } from "../chat";
import { useHelperWork } from "./hooks";
import { endReason, isEnded } from "./words";

/**
 * What a helper block opens to: the helper's own messages, its activity, and its result,
 * drawn the way the chat draws them. It loads with `runs.get` the first time any block asks
 * for this helper, then the store's events keep it current. Approval and question cards show
 * one line with the decision, because the live card is already in the chat.
 */
export function HelperTranscript(props: { item: HelperItem; botId: string; id?: string }) {
  const { item } = props;
  const work = useHelperWork(item.helperRunId, true);
  // A helper's words are not the bot's, so they are drawn without the bot's colour.
  const context = useMemo<ChatRenderContext>(
    () => ({ botId: props.botId, bot: null, nested: true }),
    [props.botId],
  );
  // The brief is the helper's first message from KivoBot. The block's title stands for it.
  const items = work.items.filter((i) => i.kind !== "user_message");
  const reason = isEnded(item.status) ? endReason(item.status, work.run) : null;

  let body: React.ReactNode;
  if (items.length === 0 && work.status === "loading") {
    body = (
      <div className="flex flex-col gap-2" aria-busy="true">
        <span className="sr-only">{t("helpers.transcript.loading")}</span>
        <Skeleton className="h-4 w-2/3 rounded-control" />
        <Skeleton className="h-4 w-1/2 rounded-control" />
      </div>
    );
  } else if (items.length === 0 && work.status === "error") {
    body = (
      <p className="flex flex-wrap items-center gap-2 text-small text-danger" role="alert">
        {t("helpers.transcript.error", { reason: work.error ?? "" })}
        <Button onClick={() => void work.retry()}>{t("helpers.transcript.retry")}</Button>
      </p>
    );
  } else if (items.length === 0) {
    body = <p className="text-small text-muted">{t("helpers.transcript.empty")}</p>;
  } else {
    body = <ItemList items={items} context={context} />;
  }

  return (
    <div id={props.id} data-testid="helper-transcript" className="flex flex-col gap-3">
      {body}
      {reason && item.status !== "cancelled" ? (
        <p className="text-small text-muted">{t("helpers.transcript.failedReason", { reason })}</p>
      ) : null}
    </div>
  );
}

import { type HelperItem, LIMITS } from "@kivobot/contracts";
import { Button, Skeleton } from "@kivobot/ui";
import { Check, CornerLeftUp, SearchCheck } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { call } from "../../client/rpc";
import { t } from "../../copy/en";
import { useAppStore, useConnectionStatus } from "../../hooks";
import { type ChatRenderContext, type ItemRendererProps, renderItem, revealItem } from "../chat";
import { Reveal } from "./HelperBlock";
import { HelperTranscript } from "./HelperTranscript";
import {
  useEndedRunDetails,
  useHelperModel,
  useHelperRunRecord,
  useHelperWork,
  useNow,
} from "./hooks";
import { ModelTags, StateAnnouncer, StateLine, StopHelper } from "./parts";
import { useHelpersStore } from "./store";
import {
  elapsedMs,
  elapsedText,
  endReason,
  findingsMessage,
  isActive,
  quoteOf,
  resultOf,
} from "./words";

/** The marker the second-opinion action leaves under each answer, so a verdict can find it. */
export const ANSWER_MARKER = "data-second-opinion-for";

/**
 * Brings the checked answer into view with the chat's revealItem, which loads older pages
 * when it must, then puts focus on that answer's "Check with another model" action.
 */
async function showAnswer(botId: string, itemId: string): Promise<boolean> {
  if (!(await revealItem(botId, itemId, { focus: false }))) return false;
  const marker = document.querySelector<HTMLElement>(`[${ANSWER_MARKER}="${CSS.escape(itemId)}"]`);
  marker?.focus({ preventScroll: true });
  return true;
}

function SendFindings(props: {
  item: HelperItem;
  botId: string;
  text: string;
  model: string;
  answerQuote: string | null;
}) {
  const { item } = props;
  const message = findingsMessage(props.model, props.text, LIMITS.messageText, props.answerQuote);
  // Sent before the checked answer was on this page, the message had no quote.
  const plain = findingsMessage(props.model, props.text, LIMITS.messageText);
  const sentHere = useHelpersStore((s) => s.sent[item.id] ?? false);
  const markSent = useHelpersStore((s) => s.markSent);
  // After a reload: the findings are already in the chat as the user's message.
  const sentBefore = useAppStore((s) => {
    for (const id of s.chats[props.botId]?.ids ?? []) {
      const i = s.items[id];
      if (i?.kind === "user_message" && (i.text === message || i.text === plain)) return true;
    }
    return false;
  });
  const { connection } = useConnectionStatus();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sent = sentHere || sentBefore;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        data-testid="verdict-send"
        busy={busy}
        disabled={sent || connection !== "open"}
        disabledReason={sent ? undefined : t("helpers.block.sendOffline")}
        icon={sent ? <Check className="size-4" strokeWidth={1.5} aria-hidden="true" /> : undefined}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            // The same client id each time, so a second press cannot send it twice.
            await call("chat.send", {
              botId: props.botId,
              text: message,
              clientId: `second-opinion-${item.id}`,
            });
            markSent(item.id);
          } catch (e) {
            setError(
              t("helpers.verdict.couldNotSend", {
                reason: e instanceof Error ? e.message : String(e),
              }),
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        {sent
          ? t("helpers.verdict.sent")
          : busy
            ? t("helpers.verdict.sending")
            : t("helpers.verdict.send")}
      </Button>
      {error ? (
        <span role="alert" className="text-small text-danger">
          {error}
        </span>
      ) : null}
    </div>
  );
}

/**
 * A second opinion in the chat (master plan 4.20): the model that checked, the answer it
 * checked with a link to it, the verdict as Markdown, and one button that sends the findings
 * to the bot as a message from the user.
 */
export function VerdictBlock({ item, context }: ItemRendererProps<"helper">) {
  const run = useHelperRunRecord(item.helperRunId);
  useEndedRunDetails(item, run);
  const model = useHelperModel(item, run);
  const done = item.status === "completed";
  const work = useHelperWork(item.helperRunId, done);
  const about = useAppStore((s) => (item.aboutItemId ? (s.items[item.aboutItemId] ?? null) : null));
  const { connection } = useConnectionStatus();
  const open = useHelpersStore((s) => s.open[item.id] ?? false);
  const setOpen = useHelpersStore((s) => s.setOpen);
  const active = isActive(item.status);
  // Offline, the state is the last one known, so the clock stops too.
  const now = useNow(active && connection === "open");
  const ref = useRef<HTMLElement>(null);
  const [missing, setMissing] = useState(false);
  const result = resultOf(work.items);
  const context2 = useMemo<ChatRenderContext>(
    () => ({ botId: context.botId, bot: null, nested: true }),
    [context.botId],
  );
  const reason = endReason(item.status, run);
  const time = item.status === "queued" ? null : elapsedText(elapsedMs(item, run, now));
  const botName = context.bot?.name ?? "";
  const quote = about && about.kind === "bot_message" ? quoteOf(about.text) : null;

  return (
    <section
      ref={ref}
      aria-label={t("helpers.block.verdictRegionLabel", { model: model.name })}
      data-testid="verdict-block"
      data-status={item.status}
      data-helper-run={item.helperRunId}
      className="flex w-full max-w-(--reading-width) flex-col gap-3 rounded-card bg-surface-1 p-3 text-body"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="flex min-w-0 flex-1 basis-64 flex-wrap items-center gap-x-2 gap-y-1">
          <SearchCheck
            className="size-4 shrink-0 text-muted"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <span className="font-semibold">{t("helpers.verdict.title")}</span>
          <span className="font-medium" data-testid="helper-model">
            {model.name}
          </span>
          <ModelTags tags={model.tags} />
        </span>
        <span className="flex items-center gap-2">
          <StateLine status={item.status} time={time} offline={connection !== "open"} />
          {active ? <StopHelper runId={item.helperRunId} name={model.name} /> : null}
        </span>
      </div>

      <div className="flex flex-col gap-1 text-small text-muted" data-testid="verdict-about">
        <span>
          {quote !== null
            ? t("helpers.verdict.on", { bot: botName })
            : t("helpers.verdict.onUnknown")}
        </span>
        {quote !== null ? (
          <blockquote className="border-l-2 border-border-control pl-3 text-fg">{quote}</blockquote>
        ) : null}
        {item.aboutItemId ? (
          <span className="flex flex-wrap items-center gap-2">
            <Button
              variant="text"
              className="-ml-3"
              data-testid="verdict-show-answer"
              icon={<CornerLeftUp className="size-4" strokeWidth={1.5} aria-hidden="true" />}
              onClick={async () => {
                if (!item.aboutItemId) return;
                setMissing(!(await showAnswer(context.botId, item.aboutItemId)));
              }}
            >
              {t("helpers.verdict.showAnswer")}
            </Button>
            {missing ? <span role="status">{t("helpers.verdict.answerNotFound")}</span> : null}
          </span>
        ) : null}
      </div>

      {active ? (
        <p className="text-small text-muted">
          {t("helpers.verdict.checking", { model: model.name })}
        </p>
      ) : done ? (
        result ? (
          <div data-testid="verdict-text">{renderItem(result, context2)}</div>
        ) : work.status === "error" ? (
          <p role="alert" className="flex flex-wrap items-center gap-2 text-small text-danger">
            {t("helpers.transcript.error", { reason: work.error ?? "" })}
            <Button onClick={() => void work.retry()}>{t("helpers.transcript.retry")}</Button>
          </p>
        ) : work.status === "loading" ? (
          <div aria-busy="true" className="flex flex-col gap-2">
            <span className="sr-only">{t("helpers.verdict.loading")}</span>
            <Skeleton className="h-4 w-2/3 rounded-control" />
          </div>
        ) : (
          <p className="text-small text-muted">{t("helpers.verdict.noVerdict")}</p>
        )
      ) : reason ? (
        <p className="text-small text-muted" data-testid="helper-reason">
          {reason}
        </p>
      ) : null}

      {done && result && result.kind === "bot_message" ? (
        <SendFindings
          item={item}
          botId={context.botId}
          text={result.text}
          model={model.name}
          answerQuote={quote}
        />
      ) : null}

      <div className="flex flex-col">
        <Button
          variant="text"
          className="-ml-3 self-start"
          aria-expanded={open}
          data-testid="helper-toggle"
          onClick={() => setOpen(item.id, !open)}
        >
          {open ? t("helpers.block.hideWork") : t("helpers.block.showWork")}
        </Button>
        <Reveal open={open}>
          <div className="pt-2">
            <HelperTranscript item={item} botId={context.botId} />
          </div>
        </Reveal>
      </div>
      <StateAnnouncer status={item.status} name={model.name} />
    </section>
  );
}

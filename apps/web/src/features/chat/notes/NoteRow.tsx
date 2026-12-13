import type { NoteItem, NoteKind } from "@kivobot/contracts";
import { Button, cn } from "@kivobot/ui";
import {
  ArrowLeftRight,
  ArrowRight,
  BellRing,
  Bot,
  CalendarCheck,
  CalendarClock,
  CircleStop,
  Clock,
  FileLock,
  FilePen,
  Gauge,
  ImageOff,
  type LucideIcon,
  MessageSquareReply,
  Plug,
  Power,
  ScrollText,
  Sparkles,
  TriangleAlert,
  Unplug,
  Users,
  Workflow,
} from "lucide-react";
import { useState } from "react";
import { t } from "../../../copy/en";
import { useConnections } from "../../../hooks";
import { useChatHost } from "../host";
import { parseTime, timeLabel, whenLabel } from "../logic/format";
import { Markdown } from "../markdown/Markdown";
import { type ItemRendererProps, noteRendererFor, useRegistryVersion } from "../registry";
import { runAgain } from "../state";

const ICONS: Record<NoteKind, LucideIcon> = {
  session_started: Sparkles,
  conversation_reset: Sparkles,
  engine_changed: ArrowLeftRight,
  run_stopped: CircleStop,
  run_failed: TriangleAlert,
  run_interrupted: Power,
  rate_limited: Gauge,
  routine_run: CalendarClock,
  routine_saved: CalendarCheck,
  bot_created: Bot,
  peer_request_in: MessageSquareReply,
  peer_request_out: ArrowRight,
  peer_reply: MessageSquareReply,
  card_expired: Clock,
  handoff_out: ArrowRight,
  handoff_in: MessageSquareReply,
  app_connect: Plug,
  back_from_snooze: BellRing,
  helper_unavailable: Unplug,
  helper_read_only: FileLock,
  images_not_seen: ImageOff,
  files_changed: FilePen,
  group_card: Users,
  workflow_step: Workflow,
};

/** Notes about something that went wrong carry a mark in a state colour as well as the icon. */
const PROBLEMS: readonly NoteKind[] = [
  "run_failed",
  "run_interrupted",
  "rate_limited",
  "card_expired",
];

/** Notes that carry a bot's own words, which may hold Markdown such as a link. */
const BOT_WORDS: readonly NoteKind[] = [
  "peer_request_in",
  "peer_request_out",
  "peer_reply",
  "handoff_in",
  "handoff_out",
];

function RunAgainButton(props: { runId: string | null; label: string }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (props.runId === null) return null;
  const runId = props.runId;
  return (
    <>
      <Button
        busy={busy}
        onClick={async () => {
          setBusy(true);
          setError(null);
          try {
            await runAgain(runId);
          } catch (e) {
            setError(
              t("chat.note.couldNotRunAgain", {
                reason: e instanceof Error ? e.message : String(e),
              }),
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        {props.label}
      </Button>
      {error ? (
        <span role="alert" className="text-small text-danger">
          {error}
        </span>
      ) : null}
    </>
  );
}

function RateLimitedNote({ item, context }: ItemRendererProps<"note">) {
  const { byId } = useConnections();
  const host = useChatHost();
  const connection = context.bot ? byId[context.bot.connectionId] : undefined;
  const provider = connection?.displayName ?? connection?.label ?? null;
  const resets = parseTime(item.ref);
  const text =
    provider === null
      ? item.text
      : resets
        ? t("chat.note.rateLimitedReset", {
            provider,
            time: whenLabel(resets, new Date(), (word, vars) => t(`chat.when.${word}`, vars)),
          })
        : t("chat.note.rateLimited", { provider });
  return (
    <NoteLine item={item} text={text} tone="warning">
      {host.onSwitchProvider ? (
        <Button onClick={() => host.onSwitchProvider?.(item.botId)}>
          {t("chat.note.switchProvider")}
        </Button>
      ) : null}
    </NoteLine>
  );
}

function NoteLine(props: {
  item: NoteItem;
  text: string;
  tone?: "warning" | "danger" | "muted";
  children?: React.ReactNode;
}) {
  const Icon = ICONS[props.item.note];
  const tone = props.tone ?? (PROBLEMS.includes(props.item.note) ? "warning" : "muted");
  return (
    <div
      data-testid="note"
      data-note={props.item.note}
      className={cn(
        "flex max-w-(--reading-width) flex-wrap items-center gap-x-3 gap-y-2 text-small",
        tone === "muted" ? "text-muted" : "rounded-card bg-surface-2 px-3 py-2 text-fg",
      )}
    >
      <div className="flex min-w-0 flex-1 items-start gap-2">
        <Icon
          className={cn(
            "mt-0.5 size-4 shrink-0",
            tone === "warning" ? "text-warning" : tone === "danger" ? "text-danger" : "text-muted",
          )}
          strokeWidth={1.5}
          aria-hidden="true"
        />
        <div className="min-w-0 [overflow-wrap:anywhere]">
          {/* Read first, as "You, 4:02 PM" is for a message, so the note has a name. */}
          <span className="sr-only">
            {t("chat.note.label", { time: timeLabel(props.item.createdAt) })}{" "}
          </span>
          {BOT_WORDS.includes(props.item.note) ? (
            <Markdown text={props.text} note className="space-y-1" />
          ) : (
            props.text
          )}
        </div>
      </div>
      {props.children ? (
        <div className="flex flex-wrap items-center gap-2">{props.children}</div>
      ) : null}
    </div>
  );
}

function Divider(props: { item: NoteItem; text: string }) {
  return (
    <div
      data-testid="note"
      data-note={props.item.note}
      className="flex items-center gap-3 text-caption text-muted"
    >
      <span aria-hidden="true" className="h-px flex-1 bg-border" />
      <span>{props.text}</span>
      <span aria-hidden="true" className="h-px flex-1 bg-border" />
    </div>
  );
}

/** The core's `ref` on the note that shows the summary sent with a switch (T33). */
export const SWITCH_SUMMARY_REF = "switch_summary";

/**
 * The summary of the recent chat that went with a switch from the model picker (T33). Long
 * summaries show four lines first, with a button for the rest.
 */
function SummaryNote(props: { item: NoteItem }) {
  const [all, setAll] = useState(false);
  const long = props.item.text.length > 320 || props.item.text.split("\n").length > 4;
  return (
    <div
      data-testid="note"
      data-note="switch_summary"
      className="flex max-w-(--reading-width) flex-col gap-1 rounded-card bg-surface-2 px-3 py-2 text-small"
    >
      <div className="flex items-center gap-2 text-caption font-medium text-muted">
        <ScrollText className="size-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />
        <span>{t("picker.summary.title")}</span>
        <span className="sr-only">
          {t("chat.note.label", { time: timeLabel(props.item.createdAt) })}
        </span>
      </div>
      <p
        className={cn(
          "whitespace-pre-wrap text-fg [overflow-wrap:anywhere]",
          all ? null : "line-clamp-4",
        )}
      >
        {props.item.text}
      </p>
      {long ? (
        <Button
          variant="text"
          className="self-start"
          aria-expanded={all}
          onClick={() => setAll((v) => !v)}
        >
          {t(all ? "picker.summary.showLess" : "picker.summary.showAll")}
        </Button>
      ) : null}
    </div>
  );
}

/** The built-in row for each note kind (master plan 6.1). */
export function DefaultNoteRow({ item, context }: ItemRendererProps<"note">) {
  switch (item.note) {
    case "conversation_reset":
      return <Divider item={item} text={item.text || t("chat.note.newConversation")} />;
    case "engine_changed":
      if (item.ref === SWITCH_SUMMARY_REF) return <SummaryNote item={item} />;
      return <Divider item={item} text={item.text} />;
    case "session_started":
      return <Divider item={item} text={item.text} />;
    case "rate_limited":
      return <RateLimitedNote item={item} context={context} />;
    case "run_failed":
      return (
        <NoteLine item={item} text={item.text} tone="danger">
          <RunAgainButton runId={item.runId} label={t("chat.note.retryRun")} />
        </NoteLine>
      );
    case "card_expired":
      return (
        <NoteLine item={item} text={item.text || t("chat.note.cardExpired")}>
          <RunAgainButton runId={item.runId} label={t("chat.note.runAgain")} />
        </NoteLine>
      );
    default:
      return <NoteLine item={item} text={item.text} />;
  }
}

/** A note, drawn by a registered renderer for its kind when there is one. */
export function NoteRow(props: ItemRendererProps<"note">) {
  useRegistryVersion();
  const Custom = noteRendererFor(props.item.note);
  return Custom ? <Custom {...props} /> : <DefaultNoteRow {...props} />;
}

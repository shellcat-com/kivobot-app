import type { Bot, NoteItem } from "@kivobot/contracts";
import { BotAvatar, Button, cn } from "@kivobot/ui";
import {
  ArrowRight,
  CircleAlert,
  CircleCheck,
  CircleDot,
  CircleStop,
  Clock,
  type LucideIcon,
  MessageSquareReply,
} from "lucide-react";
import { t } from "../../copy/en";
import { useBot } from "../../hooks";
import type { ItemRendererProps } from "../chat";
import { Markdown } from "../chat/markdown/Markdown";
import { shell } from "../shell/store";

// The hand-off notes in both chats (master plan 4.18). The daemon writes them as text:
//
//   handoff_out: "Handed to Researcher.", the note quoted with "> ", then the state of the
//                target's run ("Waiting to start.", "Working on it.", "Done." and the first
//                lines of the answer, "Failed: …"). `ref` is the target bot's id.
//   handoff_in:  "Handed over from Kivo." and the note quoted. `ref` is the source bot's id.
//
// These rows draw that text with the other bot's avatar and an Open link.

export type HandOffState = "waiting" | "working" | "needsYou" | "done" | "failed" | "stopped";

export interface ParsedHandOff {
  header: string;
  note: string;
  /** The first line after the note, such as "Working on it." */
  stateLine: string;
  state: HandOffState | null;
  /** The first lines of the answer, after "Done." */
  result: string;
}

const STATES: Array<[string, HandOffState]> = [
  ["Waiting to start", "waiting"],
  ["Working on it", "working"],
  ["Needs you", "needsYou"],
  ["Done", "done"],
  ["Failed", "failed"],
  ["Stopped", "stopped"],
  ["Cut off", "failed"],
  ["It needed you", "failed"],
];

export function parseHandOffNote(text: string): ParsedHandOff {
  const lines = text.split("\n");
  const header = (lines[0] ?? "").trim();
  let i = 1;
  const quoted: string[] = [];
  while (i < lines.length && (lines[i] ?? "").startsWith(">")) {
    quoted.push((lines[i] ?? "").replace(/^> ?/, ""));
    i++;
  }
  const rest = lines.slice(i);
  const stateLine = (rest[0] ?? "").trim();
  const state = STATES.find(([prefix]) => stateLine.startsWith(prefix))?.[1] ?? null;
  return {
    header,
    note: quoted.join("\n").trim(),
    stateLine,
    state,
    result: rest.slice(1).join("\n").trim(),
  };
}

const STATE_ICONS: Record<HandOffState, LucideIcon> = {
  waiting: Clock,
  working: CircleDot,
  needsYou: CircleAlert,
  done: CircleCheck,
  failed: CircleAlert,
  stopped: CircleStop,
};

const STATE_TONE: Record<HandOffState, string> = {
  waiting: "text-muted",
  working: "text-muted",
  needsYou: "text-warning",
  done: "text-success",
  failed: "text-danger",
  stopped: "text-muted",
};

function BotName({ bot, fallback }: { bot: Bot | null; fallback: string }) {
  if (!bot) return <span className="font-medium">{fallback}</span>;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5 align-middle font-medium text-fg">
      <BotAvatar shape={bot.avatar.shape} color={bot.avatar.color} size={24} animate={false} />
      <span className="truncate">{bot.name}</span>
    </span>
  );
}

function NoteQuote({ text }: { text: string }) {
  if (!text) return null;
  return (
    <blockquote
      aria-label={t("handoff.note.yourNote")}
      className="border-l-2 border-border-control pl-3 text-small whitespace-pre-wrap text-muted [overflow-wrap:anywhere]"
    >
      {text}
    </blockquote>
  );
}

function OpenButton({ bot }: { bot: Bot | null }) {
  if (!bot) return null;
  return (
    <Button
      variant="text"
      className="-ml-3"
      onClick={() => shell().openBot(bot.id)}
      data-testid="handoff-open"
    >
      {t("handoff.note.open", { name: bot.name })}
    </Button>
  );
}

function Frame(props: { item: NoteItem; icon: LucideIcon; children: React.ReactNode }) {
  const Icon = props.icon;
  return (
    <div
      data-testid="note"
      data-note={props.item.note}
      className="flex max-w-(--reading-width) gap-3 rounded-card bg-surface-2 px-3 py-2 text-small"
    >
      <Icon className="mt-1 size-4 shrink-0 text-muted" strokeWidth={1.5} aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-col gap-2">{props.children}</div>
    </div>
  );
}

/** "Handed to Researcher": the note, the state of that work as it changes, then the result. */
export function HandOffOutNote({ item }: ItemRendererProps<"note">) {
  return <HandOffOutView item={item} target={useBot(item.ref)} />;
}

export function HandOffOutView({ item, target }: { item: NoteItem; target: Bot | null }) {
  const parsed = parseHandOffNote(item.text);
  const StateIcon = parsed.state ? STATE_ICONS[parsed.state] : null;
  return (
    <Frame item={item} icon={ArrowRight}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-fg">
        <span>{t("handoff.note.to")}</span>
        <BotName bot={target} fallback={t("handoff.note.unknownBot")} />
      </div>
      <NoteQuote text={parsed.note} />
      {parsed.stateLine ? (
        <p
          data-testid="handoff-state"
          data-state={parsed.state ?? "other"}
          aria-live="polite"
          className={cn(
            "flex items-center gap-1.5 font-medium",
            parsed.state ? STATE_TONE[parsed.state] : "text-muted",
          )}
        >
          {StateIcon ? <StateIcon className="size-4" strokeWidth={1.5} aria-hidden="true" /> : null}
          {parsed.stateLine.replace(/\.$/, "")}
        </p>
      ) : null}
      {parsed.result ? (
        <div className="line-clamp-4 text-fg" data-testid="handoff-result">
          <Markdown text={parsed.result} note className="space-y-1" />
        </div>
      ) : null}
      <div>
        <OpenButton bot={target} />
      </div>
    </Frame>
  );
}

/** "Handed over from Kivo": the note, and a link back to where the work came from. */
export function HandOffInNote({ item }: ItemRendererProps<"note">) {
  return <HandOffInView item={item} source={useBot(item.ref)} />;
}

export function HandOffInView({ item, source }: { item: NoteItem; source: Bot | null }) {
  const parsed = parseHandOffNote(item.text);
  return (
    <Frame item={item} icon={MessageSquareReply}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-fg">
        <span>{t("handoff.note.from")}</span>
        <BotName bot={source} fallback={t("handoff.note.unknownBot")} />
      </div>
      <NoteQuote text={parsed.note} />
      <div>
        <OpenButton bot={source} />
      </div>
    </Frame>
  );
}
